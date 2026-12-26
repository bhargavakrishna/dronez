-- What operators last set for a site, so it is the same on every node and outlives the last viewer.
ALTER TABLE sites ADD COLUMN live_constraints jsonb, ADD COLUMN live_target jsonb;
GRANT UPDATE (live_constraints, live_target) ON sites TO dronez_app;
