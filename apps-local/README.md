Local app sources for `docker build`. `scripts/pack-local.sh` puts `<app>.tar.gz` (and `tegel.tar.gz`) here;
the Dockerfile then builds those instead of the GitLab archives. The tarballs are not committed.
