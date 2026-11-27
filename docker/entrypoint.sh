#!/bin/sh
# Starts MariaDB, then runs Apache in the foreground.
# The administrator (root) password is set by the user in the browser on first use (setup.php), it is not stored
# anywhere: until then a single-use account exists, its secret only inside the container (/run/oe-setup).
# root always logs in through the socket inside the container as well (backups, export, maintenance).
# Older installations with OE_ROOT_PASSWORD in .env: that password is set on the first start, as before.
set -e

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

# first use: administrator password not set yet -> single-use account for the browser page (tools/oe-setup-init.sh,
# the same as the installation without Docker uses)
/usr/local/bin/oe-setup-init www-data

# Stop MariaDB cleanly when the container stops.
trap 'mariadb-admin --protocol=socket -u root shutdown; exit 0' TERM INT

. /etc/apache2/envvars
mkdir -p "$APACHE_RUN_DIR" "$APACHE_LOCK_DIR" "$APACHE_LOG_DIR"
apache2 -DFOREGROUND &
wait $!
