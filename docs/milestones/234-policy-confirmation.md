# 234 · Verify both policy writes in the access matrix test

The clean browser run passed 518 tests and skipped three. In the remaining
Traditional Chinese case the switch was still disabled after five seconds.
The policy transaction processes grants across organizations. Four focused
runs passed without reproducing the delay.

The test now checks the exact PUT response and dialog dismissal for enrollment
and revocation before checking the switch and grant states. It retains both
UI assertions and the original test deadline. All three locales passed, as
did the test ID contract, lint and type checks. No product behavior changed.
The live execution dependencies recorded in milestone 230 remain open.
