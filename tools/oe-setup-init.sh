#!/bin/sh
# open enventory: prepares the first use as long as the administrator (root) has no password.
# Used by the Docker container (docker/entrypoint.sh) and the installation without Docker (systemd unit
# open-enventory-setup.service, install-native-linux.sh); runs as root, MariaDB must be running.
#
#   oe-setup-init.sh [web server user]      default www-data
#
# root has no password yet: a single-use account oe_setup that may only change accounts; its secret only in
# /run/oe-setup (memory, readable by the web server). Whoever opens the web page first chooses the password
# (setup.php, as with WordPress or Nextcloud), which then removes account and secret. root keeps its socket
# login (backups, maintenance) and needs no stored password.
# root has a password: account and secret are removed (if left over).
set -e

setup_dir=/run/oe-setup
web_user=${1:-www-data}

has_password=$(mariadb --protocol=socket -u root -N -e "SELECT COUNT(*) FROM mysql.global_priv WHERE User='root' AND Host='localhost' AND Priv LIKE '%\"authentication_string\":\"*%'")
if [ "$has_password" = 0 ]; then
	secret=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
	mariadb --protocol=socket -u root <<SQL
DROP USER IF EXISTS oe_setup@localhost;
CREATE USER oe_setup@localhost IDENTIFIED BY '${secret}';
GRANT CREATE USER ON *.* TO oe_setup@localhost;
FLUSH PRIVILEGES;
SQL
	rm -rf "$setup_dir"
	mkdir -p "$setup_dir"
	printf '%s' "$secret" > "$setup_dir/secret"
	chown -R "$web_user:$web_user" "$setup_dir"
	chmod 700 "$setup_dir"
	chmod 600 "$setup_dir"/*
	echo "open enventory: open the web page and choose the administrator (root) password"
else
	mariadb --protocol=socket -u root -e "DROP USER IF EXISTS oe_setup@localhost" >/dev/null 2>&1 || true
	rm -rf "$setup_dir"
fi
