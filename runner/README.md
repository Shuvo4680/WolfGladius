# WolfGladius Playwright Runner


## Authorized target execution

The runner accepts test execution only from the local Arena service using
`X-Runner-Internal-Token`. Configure the same `RUNNER_INTERNAL_TOKEN` in the
root `.env` used by Arena and the Runner systemd unit.

`POST /runner/execute` requires `target_url`, `ownership_confirmed: true`,
and 1–20 supported test cases (`title`, `text`, or `click`). Only public HTTPS
targets on port 443 are accepted. Browser requests are restricted to the
authorized hostname; cross-origin navigation and subresources are blocked.
The Runner binds to `127.0.0.1` and must not be exposed directly to the Internet.

This is a constrained MVP runner, not a general-purpose Playwright script
executor. Arbitrary JavaScript, arbitrary URLs, HTTP targets, private networks,
and unrestricted load testing are not supported.
