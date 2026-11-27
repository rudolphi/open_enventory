# open enventory: Apache, PHP and MariaDB in one container.
# One container on purpose: open enventory's users are MySQL accounts created as user@localhost,
# which only works when PHP and the database share a host.
FROM ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
        apache2 libapache2-mod-php \
        php-mysql php-gd php-mbstring php-imagick php-xml php-zip php-curl php-intl php-pear \
        mariadb-server mariadb-client \
        ghostscript poppler-utils imagemagick \
        ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /var/www/html/index.html

COPY docker/php.ini /tmp/oe-php.ini
RUN for d in /etc/php/*/apache2/conf.d /etc/php/*/cli/conf.d; do cp /tmp/oe-php.ini "$d/99-open-enventory.ini"; done \
    && rm /tmp/oe-php.ini
COPY docker/mariadb.cnf /etc/mysql/mariadb.conf.d/99-open-enventory.cnf
COPY docker/entrypoint.sh /usr/local/bin/oe-entrypoint
COPY tools/oe-setup-init.sh /usr/local/bin/oe-setup-init
RUN chmod 755 /usr/local/bin/oe-entrypoint /usr/local/bin/oe-setup-init

COPY open_enventory_2026-11-27/ /var/www/html/

EXPOSE 80
VOLUME ["/var/lib/mysql"]
ENTRYPOINT ["/usr/local/bin/oe-entrypoint"]
