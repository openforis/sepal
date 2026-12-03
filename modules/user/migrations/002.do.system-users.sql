-- A user's id becomes its POSIX uid and gid, and NSS serves only uids from 10000 up. An imported database
-- already numbers past every migrated uid, so only one that holds no such identity starts at 10000.
SELECT setval(pg_get_serial_sequence('sepal_user', 'id'), 10000, false)
WHERE NOT EXISTS (SELECT 1 FROM sepal_user WHERE GREATEST(id, uid, gid) >= 10000);

-- The administrators that bootstrap gives credentials and a home on start. Selecting only the missing ones,
-- rather than ON CONFLICT, draws no id for a row that already exists.
INSERT INTO sepal_user (username, admin, "system_user", status)
SELECT seed.username, seed.admin, seed."system_user", 'ACTIVE'
FROM (VALUES ('sepaladmin', true, true), ('admin', true, false)) AS seed (username, admin, "system_user")
WHERE NOT EXISTS (SELECT 1 FROM sepal_user WHERE sepal_user.username = seed.username::citext);
