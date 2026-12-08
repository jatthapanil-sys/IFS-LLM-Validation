# CI/CD setup checklist

- [ ] Push the project to a private GitHub repository.
- [ ] Add `BASE_URL` and a newly rotated `API_TOKEN` as GitHub Actions secrets.
- [ ] Add `AUTH_SCHEME` and `USER_ID` as repository variables if the defaults are not correct.
- [ ] Confirm `.env` is not tracked (`git status --ignored`).
- [ ] Run the standard `Quality Engineering CI` workflow on a pull request.
- [ ] Register a dedicated Windows self-hosted runner with network access to IFS.
- [ ] Run `IFS WIS Integration Tests` manually and inspect the uploaded artifacts.
- [ ] Confirm exact-filename cleanup is safe for the selected test account.
- [ ] Add `OPENAI_API_KEY` only if the optional AI evaluation workflow is approved.
- [ ] Replace starter AI test cases with approved application-specific datasets and thresholds.
- [ ] Restrict self-hosted runner access to trusted workflows and repositories.
