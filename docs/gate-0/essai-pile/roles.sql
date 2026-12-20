CREATE ROLE nt_owner LOGIN PASSWORD 'essai'; CREATE ROLE nt_app LOGIN PASSWORD 'essai'; CREATE ROLE nt_worker LOGIN PASSWORD 'essai'; CREATE ROLE nt_auth LOGIN PASSWORD 'essai'; CREATE ROLE nt_definer NOLOGIN BYPASSRLS; CREATE ROLE nt_backup LOGIN BYPASSRLS PASSWORD 'essai';
GRANT nt_definer TO nt_owner; GRANT pg_read_all_data TO nt_backup;
CREATE DATABASE nt OWNER nt_owner;
