-- Team member emails are stored trimmed and compared without regard to capital letters,
-- so one person can never get two team members by typing their email differently.
ALTER TABLE team_members DROP CONSTRAINT team_members_email_key;
CREATE UNIQUE INDEX team_members_email_lower_key ON team_members (lower(email));
ALTER TABLE team_members ADD CONSTRAINT team_members_email_trimmed CHECK (email = btrim(email));
