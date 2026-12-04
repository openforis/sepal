#!/bin/bash

export sandbox_user=sepal-user

function exportEnvironment {
    while read line; do
      export $line
    done </etc/environment
}

function template {
    envsubst < $1 > $2
    chmod $3 $2
}


template /templates/shiny-server.conf /etc/shiny-server/shiny-server.conf 0444
template /templates/supervisord.conf /etc/supervisor/conf.d/supervisord.conf 0400

sandbox_user_id=`stat -c '%u' /home/$sandbox_user`
home_group_id=`stat -c '%g' /home/$sandbox_user`

groupadd -g ${home_group_id} sepal-user
useradd sepal-user -u ${sandbox_user_id} -g ${home_group_id} -s /usr/bin/bash

# The user controls everything in their home, so root never writes there: chown -R does not follow
# symlinks, and the files are created by the user.
userHome=/home/$sandbox_user
chown -R $sandbox_user_id:$home_group_id "$userHome"/{.ssh,.log,.shiny,.bashrc,.profile,.bash_logout} 2>/dev/null
runuser -u $sandbox_user -- bash -c '
    home=/home/$sandbox_user
    mkdir -p $home/.ssh $home/.log/shiny $home/.shiny
    rm -f $home/.ssh/authorized_keys
    printf "%s\n" "$USER_PUBLIC_KEY" > $home/.ssh/authorized_keys
    for file in .bashrc .profile .bash_logout; do
        cp --update=none /etc/skel/$file $home && chmod g+w $home/$file
    done
'

rm -rf /templates

# Unset after writing so supervisord (PID 1, exec'd below) and its children don't inherit the key.
if [ -n "$SEPAL_API_KEY" ]; then
    umask 077
    printf '%s' "$SEPAL_API_KEY" > /var/run/sepal-api-key
    chown ${sandbox_user_id}:${home_group_id} /var/run/sepal-api-key
    chmod 0600 /var/run/sepal-api-key
    # Google Application Default Credentials. google-auth exchanges the session key at token_url for the user's Google
    # access token. It needs a client ID and secret to refresh; these are placeholders. The client ID starts with a dash
    # because, without a project, Earth Engine takes its text before the first dash as the project number. Clients find
    # the file through /etc/environment: pam_env passes it to SSH logins and the Jupyter launcher, and R reads the
    # Renviron.site copied from it below.
    google_credentials=/var/run/sepal/google-credentials.json
    mkdir -m 0711 /var/run/sepal
    python3 -I -c '
import json, os, sys
credentials = {
    "type": "external_account_authorized_user",
    "token_url": "https://" + os.environ["SEPAL_HOST"] + "/api/google/token",
    "refresh_token": os.environ["SEPAL_API_KEY"],
    "client_id": "-sepal",
    "client_secret": "unused",
}
if os.environ.get("SEPAL_GOOGLE_PROJECT_ID"):
    credentials["quota_project_id"] = os.environ["SEPAL_GOOGLE_PROJECT_ID"]
json.dump(credentials, sys.stdout)
' > $google_credentials \
        && printf '%s\n' "GOOGLE_APPLICATION_CREDENTIALS=$google_credentials" >> /etc/environment
    chown ${sandbox_user_id}:${home_group_id} $google_credentials
    chmod 0400 $google_credentials
    unset SEPAL_API_KEY
fi

# Must stay in the environment: pysepal reads it with os.getenv() at import time.
if [ -n "$CARTODB_BASEMAP_KEY" ]; then
    printf '%s\n' "CARTODB_BASEMAP_KEY=$CARTODB_BASEMAP_KEY" >> /etc/environment
fi

printf '%s\n' \
    "R_LIBS_USER=/home/$sandbox_user/.R/library" \
    "R_LIBS_SITE=/usr/local/lib/R/site-library:/usr/lib/R/site-library:/usr/lib/R/library:/shiny/library" \
    >> /etc/environment

cp /etc/environment /etc/R/Renviron.site
sed -i -e 's/\/usr\/lib\/x86_64-linux-gnu/\/usr\/lib\/x86_64-linux-gnu:\/lib\/x86_64-linux-gnu/g' /usr/lib/R/etc/ldpaths

# SSH logins get their environment from here, not from the container's.
printf '%s\n' \
    "SEPAL_HOST=$SEPAL_HOST" \
    "SEPAL_INSTANCE_TYPE=$SEPAL_INSTANCE_TYPE" \
    >> /etc/environment

exportEnvironment
exec /usr/bin/supervisord -c /etc/supervisor/conf.d/supervisord.conf
