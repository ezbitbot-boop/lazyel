# Optional operator attestation

Use a trusted checkout and an operator account that does not share its private
key or filesystem permissions with the agent. Merely putting a key outside the
project folder does not isolate it from another process running as the same user.

From that trusted checkout, with an already-closed run:

    node scripts/receipt-attest.mjs sign <workspace> <run-id>
    node scripts/receipt-attest.mjs sign <workspace> <run-id> <operator-private.pem>
    node scripts/receipt-attest.mjs verify <workspace> <run-id> <trusted-public.pem> <envelope.json>

The first form prints `미서명`. The second prints an Ed25519 envelope; save that
stdout separately from the agent-controlled run if you need an independent
record. The verifier takes the trusted public key separately (pin its identity
outside the agent workspace) and recomputes the whole envelope against the
identified run. Both keys must be outside that workspace. Private-key signing
is supported on POSIX only, where the owner and file mode can be checked; this
does not implement Windows ACL-based signing. The script neither creates keys
nor signs automatically. A key or envelope path that passes through a symlink is
refused, except root's own links at the top of the disk (macOS `/tmp`, `/var`).
`not-verified` comes with a `reason`.

The envelope binds the specified run ID, recorded outcome, run metadata, ledger,
report and check-log bytes. It is an attestation to the snapshot the operator
chose to sign, not an independent rerun or a statement that a claim was true
before signing. It does not change Lazyel's approval or completion decisions.
