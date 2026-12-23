# baak:config — models and efforts per harness

For relevant alerts, follow investigation and resumption in [evidence.md](../evidence.md), including without hooks.

1. Call `baak_config_open` (CLI: `baak config open`). It starts (or reuses) the local panel on 127.0.0.1 and tries to
   open the browser.
2. Show the user the returned URL. If `opened` is false, tell them they need to open it by hand. If the call fails,
   show the diagnosis: do not claim the panel opened.
3. The user is the one who configures, in the panel: five roles (simples, medio, alto, complexo, orquestrador) per
   harness. Do not pick models for them and do not edit the agent files by hand.
4. After they say they applied it, check with `baak_config_show` (CLI: `baak config doctor`) and repeat the restart or hook
   approval warnings.

This harness is `{{harness}}`; its profile is not inherited by the others.
