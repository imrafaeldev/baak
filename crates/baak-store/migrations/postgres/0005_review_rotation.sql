CREATE TABLE IF NOT EXISTS review_rotation (
    project    TEXT PRIMARY KEY REFERENCES projects(name) ON DELETE CASCADE,
    generation BIGINT NOT NULL,
    remaining  JSONB NOT NULL
);
