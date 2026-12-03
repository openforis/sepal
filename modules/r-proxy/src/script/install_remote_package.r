#!/usr/bin/env Rscript

args = commandArgs(trailingOnly = TRUE)

name <- args[1]
url <- args[2]
lib <- args[3]
repo <- args[4]

library(remotes)

# install requested library from local file

.libPaths(lib)

# CRAN tarballs are already built. Rebuilding them reruns build-stage \Sexpr code in the Rd files, which can
# need packages the package only suggests (party needs bibtex).
#
# install.packages() only warns when a package fails to install. A previously installed version would
# then pass the load check below and get bundled under the requested version.
withCallingHandlers(
    install_url(url, repos = repo, lib = lib, upgrade = 'always', build = FALSE),
    warning = function(w) if (grepl('had non-zero exit status', conditionMessage(w))) stop(conditionMessage(w), call. = FALSE)
)

# remotes records where it installed a package from. A sandbox installing this binary as another package's
# dependency would then see a package of unknown version, not a CRAN one, and reinstall it from that source.
remoteFields <- grep('^Remote', names(packageDescription(name, lib.loc = lib)), value = TRUE)
remotes:::add_metadata(system.file(package = name, lib.loc = lib), setNames(vector('list', length(remoteFields)), remoteFields))

# check if library can be loaded, otherwise uninstall it and fail

if ( ! library(name, lib.loc = lib, character.only = TRUE, logical.return = TRUE) ) {
    remove.packages(name, lib = lib)
    quit(status = 3, save = 'no')
}
