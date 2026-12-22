# Record what the task found

When you finish, write the non-trivial knowledge in a single atomic batch:

1. Gather the new facts (with a source) and the edges that link them to existing nodes.
2. Send everything in one `baak_record` call: `create_node` (with `sources` and `task`), `link` (with a `description` of
   why and how), `update_node` and `revalidate`. Use `ref` (`"$name"`) to link a new node inside the same batch.
   `simulate: true` checks without writing; nothing is written halfway — fix each error by its path and send it again.
3. Measured numbers? Record them with `baak_measure` (a metric of the `baak_metrics` catalog), so they can be queried.
4. If measurements became a canvas chart, the block can read `medicoes` straight from the graph (no retyping).

The attached resources bring what is already recorded in this task; update what exists instead of duplicating it
(`baak_merge` merges near twins; `distinctFrom` declares different facts).
