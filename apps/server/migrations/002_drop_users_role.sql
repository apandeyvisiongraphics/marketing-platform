-- Users hold login identity only. The role and the manager flag live on team_members (spec Q41).
ALTER TABLE users DROP COLUMN role;
