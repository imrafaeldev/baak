CREATE TABLE IF NOT EXISTS review_batches (
    project TEXT NOT NULL REFERENCES projects(name) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    receipt TEXT NOT NULL,
    PRIMARY KEY (project, fingerprint)
);
