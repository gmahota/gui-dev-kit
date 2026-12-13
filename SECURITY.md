# Security policy

Please report a vulnerability in the kit privately, through GitHub's "Report a vulnerability" button on the repository's Security tab. Do not open a public issue for it.

Useful reports include: a way to make `gdk check` pass on a project that violates a required check, a way for content in a repository to make the kit run code, or a secret pattern the scanner should recognise.

The guard (`.gdk/guard.mjs`) is documented as early feedback and not a security boundary; evasion by rephrasing a command is expected and is not a vulnerability. A false refusal of a legitimate command is a bug worth reporting as a normal issue.
