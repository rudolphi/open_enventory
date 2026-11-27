#!/bin/sh
# Starts MariaDB, then runs Apache in the foreground.
# The administrator (root) password is set by the user in the browser on first use (setup.php), it is not stored
# anywhere: until then a single-use account exists, its secret only inside the container (/run/oe-setup).
# root always logs in through the socket inside the container as well (backups, export, maintenance).
# Older installations with OE_ROOT_PASSWORD in .env: that password is set on the first start, as before.
set -e

OE_SETUP_DIR=/run/oe-setup

if [ -n "${OE_LAN_CIDR:-}" ]; then
    case "$OE_LAN_CIDR" in
        *[!0-9./]*|*/0*|*/*/*) echo "Invalid OE_LAN_CIDR" >&2; exit 1 ;;
        */*) ;;
        *) echo "OE_LAN_CIDR requires an IPv4 subnet in CIDR notation" >&2; exit 1 ;;
    esac
    cat > /etc/apache2/conf-enabled/open-enventory-lan.conf <<EOF
<Location "/">
    Require ip 127.0.0.1 ::1 $OE_LAN_CIDR
</Location>
EOF
fi

mkdir -p /run/mysqld
chown mysql:mysql /run/mysqld /var/lib/mysql

first_start=0
if [ ! -d /var/lib/mysql/mysql ]; then
    first_start=1
    mariadb-install-db --user=mysql --datadir=/var/lib/mysql --auth-root-authentication-method=socket >/dev/null
fi

mariadbd-safe --user=mysql --datadir=/var/lib/mysql >/dev/null 2>&1 &

i=0
until mariadb-admin --protocol=socket ping >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 60 ]; then echo "MariaDB did not start" >&2; exit 1; fi
    sleep 1
done

if [ "$first_start" = 1 ] && [ -n "${OE_ROOT_PASSWORD:-}" ]; then
    # older installations: password from .env; keep socket login for maintenance inside the container.
    mariadb --protocol=socket -u root <<SQL
ALTER USER root@localhost IDENTIFIED VIA mysql_native_password USING PASSWORD('${OE_ROOT_PASSWORD}') OR unix_socket;
FLUSH PRIVILEGES;
SQL
    echo "MariaDB initialised; log in to open enventory as root."
fi

# administrator password set? (root has a password hash besides the socket login)
root_has_password=$(mariadb --protocol=socket -u root -N -e "SELECT COUNT(*) FROM mysql.global_priv WHERE User='root' AND Host='localhost' AND Priv LIKE '%\"authentication_string\":\"*%'")
if [ "$root_has_password" = 0 ]; then
    # first use: a single-use account that may set root's password, its secret only in /run (container memory),
    # readable by the web server; whoever opens the page first chooses the password (as WordPress or Nextcloud
    # do), setup.php then removes account and secret
    secret=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
    mariadb --protocol=socket -u root <<SQL
DROP USER IF EXISTS oe_setup@localhost;
CREATE USER oe_setup@localhost IDENTIFIED BY '${secret}';
GRANT CREATE USER ON *.* TO oe_setup@localhost;
FLUSH PRIVILEGES;
SQL
    rm -rf "$OE_SETUP_DIR"
    mkdir -p "$OE_SETUP_DIR"
    printf '%s' "$secret" > "$OE_SETUP_DIR/secret"
    chown -R www-data:www-data "$OE_SETUP_DIR"
    chmod 700 "$OE_SETUP_DIR"
    chmod 600 "$OE_SETUP_DIR"/*
    echo "open enventory: open the web page and choose the administrator (root) password"
else
    mariadb --protocol=socket -u root -e "DROP USER IF EXISTS oe_setup@localhost" >/dev/null 2>&1 || true
    rm -rf "$OE_SETUP_DIR"
fi

# Stop MariaDB cleanly when the container stops.
trap 'mariadb-admin --protocol=socket -u root shutdown; exit 0' TERM INT

. /etc/apache2/envvars
mkdir -p "$APACHE_RUN_DIR" "$APACHE_LOCK_DIR" "$APACHE_LOG_DIR"
apache2 -DFOREGROUND &
wait $!
