# Web 标准案例（演示版）

The standard-case catalog is environment-configurable. Public GitHub contains only the catalog contract and prompt guidance; private source packages are never committed here.

Set `LOGOS_PRIVATE_DEMOS_MANIFEST` to a server-local JSON manifest before starting the web service. Each `root` is a trusted absolute directory owned/managed by the operator; the service resolves files beneath it, rejects traversal, copies only bounded files into the user's private project, and never launches a model or solver during import.

The three current private entries are:

- `drone-modal`: full-vehicle modal demonstration; actual free/ground execution package, modal frequency outputs and a true POST1 mode preview. Engineering acceptance remains unverified.
- `rotor-cfd`: NASA-inspired two-blade rotor, bounded CFD demonstration with force/torque/residual history. Limited iteration and no convergence/physical acceptance claim.
- `esp32-source-review`: supplied ESP32 `.epro2` archive parsing/BOM/pad-net/source-preview review. Native EDA/ERC/DRC/SPICE/manufacturing are not claimed.

Each prompt must say: read the case's `DEMO.md`, verify case identity and package hashes, create a new output directory, run the listed LOGOS commands/tools in sequence, preserve logs/results, open or download outputs, and distinguish demonstration completion from engineering acceptance. It must not refer to absent historical validation filenames or substitute the old beam/pipe/LED cases.

The private manifest is deployment data, not a public fixture. Do not place CAD, epro2, credentials, account cookies, raw solver databases, or private user paths in public GitHub. Existing public demos remain available when the environment variable is unset; production replacement requires a separate reviewed deployment and rollback backup.
