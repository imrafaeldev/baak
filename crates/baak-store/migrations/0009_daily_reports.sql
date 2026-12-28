CREATE TABLE daily_reports (
    project TEXT PRIMARY KEY REFERENCES projects(name) ON DELETE CASCADE,
    version BIGINT NOT NULL,
    body TEXT NOT NULL
);
