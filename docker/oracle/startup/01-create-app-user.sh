#!/bin/bash
# Dijalankan oleh image Oracle Free setiap container start (folder /opt/oracle/scripts/startup).
# Idempoten: membuat user aplikasi di FREEPDB1 hanya bila belum ada.
# Catatan: file ini di-source oleh runUserScripts.sh, jadi jangan memakai `exit`.

if [ -z "${APP_DB_USER}" ] || [ -z "${APP_DB_PASSWORD}" ]; then
  echo "[app-user] APP_DB_USER / APP_DB_PASSWORD kosong, lewati pembuatan user aplikasi"
else
  echo "[app-user] Memastikan user ${APP_DB_USER} ada di FREEPDB1"
  "$ORACLE_HOME"/bin/sqlplus -s "/ as sysdba" <<EOF
WHENEVER SQLERROR EXIT SQL.SQLCODE
ALTER SESSION SET CONTAINER = FREEPDB1;
DECLARE
  n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM dba_users WHERE username = UPPER('${APP_DB_USER}');
  IF n = 0 THEN
    EXECUTE IMMEDIATE 'CREATE USER ${APP_DB_USER} IDENTIFIED BY "${APP_DB_PASSWORD}" DEFAULT TABLESPACE users QUOTA UNLIMITED ON users';
    EXECUTE IMMEDIATE 'GRANT CREATE SESSION, CREATE TABLE, CREATE SEQUENCE TO ${APP_DB_USER}';
    DBMS_OUTPUT.PUT_LINE('created');
  END IF;
END;
/
EXIT
EOF
fi
