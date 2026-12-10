#!/bin/bash
set -e

echo
echo "*****************************"
echo "*** Installing R packages ***"
echo "*****************************"

export JAVA_HOME=/usr/local/lib/sdkman/candidates/java/current
export JAVA_CPPFLAGS="-I${JAVA_HOME}/include -I${JAVA_HOME}/include/linux"
export JAVA_LD_LIBRARY_PATH=${JAVA_HOME}/lib/server:${JAVA_HOME}/lib
# XLConnect runs java when it loads
export PATH=${JAVA_HOME}/bin:${PATH}
export R_DEFAULT_INTERNET_TIMEOUT=7200

# Suppress Make's command echo, while retaining compiler warnings and errors.
export MAKEFLAGS="${MAKEFLAGS:+$MAKEFLAGS }--silent --no-print-directory"

CRAN_REPO=http://localhost:8180

CRAN_PACKAGES=(
    abind
    askpass
    assertthat
    backports
    base64enc
    BH
    BiodiversityR
    BIOMASS
    bit
    bit64
    blob
    brew
    broom
    callr
    car
    caret
    cellranger
    chron
    classInt
    cli
    clipr
    collapsibleTree
    colorspace
    colourpicker
    corrplot
    countrycode
    crayon
    curl
    data.table
    DBI
    DBItest
    dbplyr
    desc
    devtools
    DiagrammeR
    dichromat
    digest
    dismo
    doMC
    doParallel
    downloader
    dplyr
    DT
    e1071
    ellipsis
    evaluate
    evir
    expss
    fansi
    fasterize
    feather
    filehash
    forcats
    foreach
    forecast
    foreign
    formatR
    formattable
    Formula
    fs
    future
    generics
    geoR
    geosphere
    ggalluvial
    ggExtra
    ggfortify
    ggmap
    ggplot2
    ggrepel
    ggthemes
    GISTools
    glmnet
    globals
    glue
    googleVis
    gridExtra
    gsubfn
    gtable
    haven
    hexbin
    highr
    Hmisc
    hms
    htmltools
    htmlwidgets
    httpuv
    httr
    igraph
    influenceR
    iterators
    jpeg
    jsonlite
    kableExtra
    keras
    knitr
    labeling
    later
    lattice
    latticeExtra
    lazyeval
    leafem
    leaflet
    leaflet.extras
    lifecycle
    listenv
    littler
    lme4
    lmfor
    lubridate
    magick
    magrittr
    manipulate
    mapproj
    maps
    mapview
    markdown
    MASS
    memoise
    mgcv
    mime
    miniUI
    missForest
    mockery
    mockr
    modelr
    moments
    multcomp
    munsell
    ncdf4
    networkD3
    nlme
    nlstools
    openssl
    outliers
    pacman
    party
    pillar
    pkgconfig
    pkgdown
    pkgKitten
    plotly
    plyr
    png
    PracTools
    praise
    prettycode
    prettyunits
    processx
    progress
    promises
    proto
    ps
    purrr
    quantmod
    R6
    ragg
    random
    randomForest
    raster
    rasterVis
    rclipboard
    RColorBrewer
    Rcpp
    RcppArmadillo
    RcppEigen
    RCurl
    readr
    readxl
    rematch
    rematch2
    rentrez
    reprex
    reshape
    reshape2
    reticulate
    rgbif
    rgexf
    RgoogleMaps
    rhandsontable
    rJava
    rlang
    rmarkdown
    Rmpi
    Rook
    rpart
    rpart.plot
    RPostgreSQL
    rprojroot
    rsconnect
    RSQLite
    RStoolbox
    rstudioapi
    rticles
    RUnit
    rvest
    RWeka
    rworldmap
    samplingbook
    scales
    selectr
    sf
    shiny
    shinyBS
    shinycssloaders
    shinydashboard
    shinyFiles
    shinyjs
    skimr
    snow
    sourcetools
    sp
    spatial
    sqldf
    stringi
    stringr
    styler
    summarytools
    survival
    sys
    taxize
    testit
    testthat
    textclean
    textshaping
    tibble
    tictoc
    tidyr
    tidyselect
    tidyverse
    tigris
    tikzDevice
    tint
    tinytex
    torch
    treemap
    tufte
    units
    UpSetR
    urltools
    utf8
    vcd
    vctrs
    vegan
    viridis
    viridisLite
    visNetwork
    vtree
    webshot
    whisker
    withr
    WorldFlora
    writexl
    xfun
    XLConnect
    xlsx
    xlsxjars
    XML
    xml2
    xtable
    xts
    yaml
    zeallot
    zoo
)

GITHUB_PACKAGES=(
    r-barnes/dggridR
    bfast2/bfast
    azvoleff/gfcanalysis
    jreiche/bayts
)

GITHUB_URLS=()
for package in "${GITHUB_PACKAGES[@]}"; do
    GITHUB_URLS+=("$CRAN_REPO/github/$package/archive/refs/heads/master.tar.gz")
done

rVector() {
    printf "'%s'," "$@" | sed 's/,$//'
}

echo "SEPAL_PROGRESS Installing R package tooling"
R --no-echo -e "install.packages('remotes', dependencies=TRUE, repos='$CRAN_REPO/')"

R CMD javareconf

# CRAN resets some of r-proxy's connections, which fails the download of those packages and their dependents
echo "SEPAL_PROGRESS Installing CRAN packages"
R --no-echo -e "
packages <- c($(rVector "${CRAN_PACKAGES[@]}"))
install.packages(packages, repos = '$CRAN_REPO/')
for (attempt in 1:2) {
    missing <- setdiff(packages, rownames(installed.packages()))
    if (length(missing)) {
        message(sprintf('SEPAL_PROGRESS Retrying %d missing CRAN packages (attempt %d/2)', length(missing), attempt))
        install.packages(missing, repos = '$CRAN_REPO/')
    }
}
"

echo "SEPAL_PROGRESS Installing GitHub R packages"
# The CRAN step installed every dependency at its current version. Upgrading would also reinstall, from
# source, each dependency whose install recorded a non-CRAN origin, as remotes can't tell its version.
R --no-echo -e "remotes::install_url(c($(rVector "${GITHUB_URLS[@]}")), repos='$CRAN_REPO/', build = FALSE, upgrade = 'never')"

echo "SEPAL_PROGRESS Installing R Torch runtime"
R --no-echo -e "torch::install_torch(cuda_version = '12.8')"

# [SECURITY] CVE-2021-23926. Remove when xlsxjars bundles a fixed XMLBeans.
# Its POI 3.13 uses XMLBeans APIs removed in 4.0.
xmlbeans_jar=$(Rscript -e 'cat(system.file("java", "xmlbeans-2.6.0.jar", package = "xlsxjars"))')
if [[ -n "$xmlbeans_jar" ]]; then
    echo "SEPAL_PROGRESS Updating XMLBeans in xlsxjars"
    xmlbeans_download=$(mktemp "${xmlbeans_jar%/*}/.xmlbeans.XXXXXX")
    trap 'rm -f -- "$xmlbeans_download"' EXIT
    curl -fsSL --output "$xmlbeans_download" \
        https://repo.maven.apache.org/maven2/org/apache/xmlbeans/xmlbeans/3.1.0/xmlbeans-3.1.0.jar
    printf '%s  %s\n' a19ea1ec835a101165f7aa3c55427e81b5f2b187bfe7689a19277c51402620b0 "$xmlbeans_download" | sha256sum --check
    chmod a+r "$xmlbeans_download"
    mv -- "$xmlbeans_download" "${xmlbeans_jar%/*}/xmlbeans-3.1.0.jar"
    rm -- "$xmlbeans_jar"
    trap - EXIT
fi

# install.packages() and install_url() only warn when a package fails to install, and a binary package
# installs even when its compiled code can't load. Each package loads in its own R process, to stay below
# R's limit on loaded DLLs.
FAILED_PACKAGES=()
CHECKED=0
TOTAL=$((1 + ${#CRAN_PACKAGES[@]} + ${#GITHUB_PACKAGES[@]}))
printf 'SEPAL_PROGRESS Checking R package loads (%s/%s)\n' "$CHECKED" "$TOTAL"
for package in remotes "${CRAN_PACKAGES[@]}" "${GITHUB_PACKAGES[@]##*/}"; do
    Rscript -e "loadNamespace('$package')" > /dev/null || FAILED_PACKAGES+=("$package")
    CHECKED=$((CHECKED + 1))
    if (( CHECKED % 25 == 0 || CHECKED == TOTAL )); then
        printf 'SEPAL_PROGRESS Checking R package loads (%s/%s)\n' "$CHECKED" "$TOTAL"
    fi
done
if (( ${#FAILED_PACKAGES[@]} )); then
    echo "Packages that fail to load: ${FAILED_PACKAGES[*]}" >&2
    exit 1
fi

echo "SEPAL_PROGRESS Checking R Torch runtime"
R --no-echo -e "if (!torch::torch_is_installed()) stop('libtorch not installed')"
