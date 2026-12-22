# JOBMON and PARTMAN inspired by: https://github.com/dbsystel/postgresql-partman-container/blob/main/Dockerfile
ARG TEMPORAL_TABLES_VERSION="1.2.2"
ARG JOBMON_VERSION="v1.4.1"
ARG JOBMON_SHA256="1dcd190107dded06a53703c2034f8e79d5f9d20e6338edfb4593a8e9a01c2c49"
# 5.5.1 fixes the background worker for PostgreSQL 18.7, whose PortalDrop refuses
# a portal that is still being set up: the 5.4.3 worker logged "cannot drop portal
# "<unnamed portal 1>" while it is being set up" and exit code 1 after every run,
# once all partition sets had been maintained and committed. An existing database
# keeps its old SQL objects until they are updated by hand, once per stack, after
# the image change (until then the worker warns once per partition set per run):
#   docker exec ps_db psql -U postgres -d ps -c "ALTER EXTENSION pg_partman UPDATE"
ARG PARTMAN_VERSION="v5.5.1"
ARG PARTMAN_SHA256="03671eb27a0dc0056a3eacf1435c0e2651dfb4d32d235fb3075e066106f68a9b"

FROM postgis/postgis:18-3.7 AS builder

ARG TEMPORAL_TABLES_VERSION
ARG JOBMON_VERSION
ARG JOBMON_SHA256
ARG PARTMAN_VERSION
ARG PARTMAN_SHA256

RUN apt-get -qq update \
  && apt-get install -y -qq --no-install-recommends \
  postgresql-server-dev-18 \
  pgxnclient \
  build-essential \
  wget \
  && rm -rf /var/lib/apt/lists/*

# see: https://pgxn.org/dist/temporal_tables/
RUN pgxn install "temporal_tables=${TEMPORAL_TABLES_VERSION}"

RUN wget -q -O pg_jobmon.tar.gz "https://github.com/omniti-labs/pg_jobmon/archive/refs/tags/${JOBMON_VERSION}.tar.gz" \
  && echo "${JOBMON_SHA256}  pg_jobmon.tar.gz" | sha256sum -c - \
  && tar zxf pg_jobmon.tar.gz \
  && cd "pg_jobmon-${JOBMON_VERSION#v}" \
  && make \
  && make install \
  && cd / \
  && rm -rf pg_jobmon.tar.gz "pg_jobmon-${JOBMON_VERSION#v}"

RUN wget -q -O pg_partman.tar.gz "https://github.com/pgpartman/pg_partman/archive/refs/tags/${PARTMAN_VERSION}.tar.gz" \
  && echo "${PARTMAN_SHA256}  pg_partman.tar.gz" | sha256sum -c - \
  && tar zxf pg_partman.tar.gz \
  && cd "pg_partman-${PARTMAN_VERSION#v}" \
  && make \
  && make install \
  && cd / \
  && rm -rf pg_partman.tar.gz "pg_partman-${PARTMAN_VERSION#v}"

FROM postgis/postgis:18-3.7

# ensure pgxnclient is available in the final build; age and rclone are the
# nightly backup's (backup.sh): the dump is encrypted inside this container
# and uploaded to nextcloud from it
RUN apt-get -qq update \
  && apt-get install -y -qq --no-install-recommends \
  pgxnclient \
  age \
  rclone \
  && rm -rf /var/lib/apt/lists/*

# mount SQL files directly into the Postgres containers’ initialization directory
# Never bake a developer's mixed or full apf2 seed into the public image.
RUN --mount=type=bind,source=init,target=/seed,ro \
    --mount=type=bind,source=public-preview.sha256,target=/public-preview.sha256,ro \
    cd /seed && sha256sum --strict -c /public-preview.sha256
COPY ./init/ /docker-entrypoint-initdb.d/
COPY public-preview-scope.sql /docker-entrypoint-initdb.d/26_publicPreviewScope.sql

# Copy only the extensions built above. Copying the whole directories would also
# replace the base image's own libraries (e.g. plpgsql.so) with the builder's,
# which apt may have upgraded to a newer Postgres minor than the final base image
# ships — the mixed 18.6 server + 18.7 libs then crash initdb with undefined symbols.
COPY --from=builder /usr/lib/postgresql/18/lib/temporal_tables.so /usr/lib/postgresql/18/lib/
COPY --from=builder /usr/lib/postgresql/18/lib/pg_partman_bgw.so /usr/lib/postgresql/18/lib/
COPY --from=builder /usr/share/postgresql/18/extension/temporal_tables* /usr/share/postgresql/18/extension/
COPY --from=builder /usr/share/postgresql/18/extension/pg_jobmon* /usr/share/postgresql/18/extension/
COPY --from=builder /usr/share/postgresql/18/extension/pg_partman* /usr/share/postgresql/18/extension/

# the nightly backup and its retention pruning, run inside the container:
#   docker exec ps_db bash ./backup.sh
# cron on the VM calls it through /root/backup/backup.sh — see CLAUDE.md (Nightly backups)
COPY backup.sh prune-backups.sh /
RUN chmod 0744 /backup.sh /prune-backups.sh
