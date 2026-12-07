-- Login emails are stored trimmed and compared without regard to capital letters,
-- like team member emails (004), so one person can never get two logins.
ALTER TABLE users DROP CONSTRAINT users_email_key;
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
ALTER TABLE users ADD CONSTRAINT users_email_trimmed CHECK (email = btrim(email));
