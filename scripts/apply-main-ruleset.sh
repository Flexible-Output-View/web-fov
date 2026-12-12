#!/usr/bin/env bash
# Apply the "Don't push to main" branch ruleset on web-fov.
#
# Mirrors the obs-studio-fov "Don't push to master" ruleset: a PR targeting
# main cannot be merged while a required status check is failing, and needs
# 1 approval. `dev` is intentionally not covered.
#
# Usage:
#   ./scripts/apply-main-ruleset.sh              # backend + angular + E2E checks (like OBS master)
#   ./scripts/apply-main-ruleset.sh --without-e2e  # backend + angular checks only
#
# The E2E check is required by default, as on obs-studio-fov master. This
# relies on .github/workflows/fov-integration-test.yml triggering on pull
# requests targeting main (it used to list the obs-studio `master` branch
# instead, so the check never ran on PRs to main).
#
# Requires: gh authenticated as a repository admin of Flexible-Output-View/web-fov.

set -euo pipefail

REPO="Flexible-Output-View/web-fov"
RULESET_NAME="Don't push to main"
WITH_E2E="true"
for arg in "$@"; do
  case "$arg" in
    --with-e2e) WITH_E2E="true" ;;
    --without-e2e) WITH_E2E="false" ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 1 ;;
  esac
done

command -v gh >/dev/null 2>&1 || { echo "error: gh CLI not found" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "error: run 'gh auth login' first" >&2; exit 1; }

RULESET_ID="$(gh api "repos/${REPO}/rulesets" --jq ".[] | select(.name == \"${RULESET_NAME}\") | .id")"
if [ -z "$RULESET_ID" ]; then
  echo "error: ruleset '${RULESET_NAME}' not found in ${REPO}" >&2
  exit 1
fi

# Required contexts are GitHub check names (job names), not workflow names:
#   test-and-lint              -> backend-tests.yml, job test-and-lint
#   test                       -> angular-tests.yml, job test
#   FOV - E2E Integration Test -> fov-integration-test.yml, job integration_test
# integration_id 15368 is the GitHub Actions app (same value as obs-studio-fov).
E2E_CHECK=''
if [ "$WITH_E2E" = "true" ]; then
  E2E_CHECK=',{"context":"FOV - E2E Integration Test","integration_id":15368}'
fi

PAYLOAD="$(cat <<JSON
{
  "name": "${RULESET_NAME}",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": {
      "exclude": [],
      "include": ["refs/heads/main"]
    }
  },
  "rules": [
    {"type": "deletion"},
    {"type": "non_fast_forward"},
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 1,
        "dismiss_stale_reviews_on_push": false,
        "required_reviewers": [],
        "require_code_owner_review": false,
        "dismissal_restriction": {"enabled": false, "allowed_actors": []},
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["merge", "squash", "rebase"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          {"context": "test-and-lint", "integration_id": 15368},
          {"context": "test", "integration_id": 15368}${E2E_CHECK}
        ]
      }
    }
  ]
}
JSON
)"

echo "Updating ruleset ${RULESET_ID} '${RULESET_NAME}' on ${REPO} (with-e2e: ${WITH_E2E})..."
printf '%s' "$PAYLOAD" | gh api --method PUT "repos/${REPO}/rulesets/${RULESET_ID}" --input -
echo "Ruleset applied. Current state:"
gh api "repos/${REPO}/rulesets/${RULESET_ID}" --jq '{name, enforcement, conditions, rules: [.rules[] | .type]}'
