# Signing the Windows app

The installer, the portable file and the app are signed as **Delivery Trainer LLC** with
Azure Artifact Signing. Windows shows that name as the publisher. The signing happens on
GitHub every time a version is built, so there is nothing to do by hand for a normal release.

## What is set up

| Where | What |
| --- | --- |
| Azure | Signing account `deliverytrainer-signing`, in the resource group `route-sheets-signing`, region Central US |
| Azure | Certificate profile `routesheets-public`, type Public Trust, for Delivery Trainer LLC |
| Azure | App registration `github-route-sheets-signing`. This is the login GitHub uses. It has the role **Artifact Signing Certificate Profile Signer** on the signing account |
| GitHub | Repository secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` |

The account name, the profile name and the publisher name are written at the top of the
`build` job in `.github/workflows/build-windows.yml`.

## Renew the secret before it runs out

The client secret lasts 24 months at most. It was created on 22 December 2026, so replace it
before **December 2028**. When it runs out, builds fail at the signing step and no new version
is published until it is replaced.

1. In the [Azure portal](https://portal.azure.com), open **App registrations**, then
   `github-route-sheets-signing`.
2. Click **Certificates & secrets**, then **Client secrets**, then **New client secret**.
3. Pick **730 days (24 months)**, click **Add**, and copy the **Value**.
4. On GitHub, open the repository's **Settings**, then **Secrets and variables**, then
   **Actions**. Click `AZURE_CLIENT_SECRET`, paste the new value and save.
5. Delete the old secret in Azure.

## Two things that must not change

- **The name on the certificate.** Installed copies only accept an update that is signed by
  "Delivery Trainer LLC". If the name ever changes, people on older versions cannot update by
  themselves and have to download the installer again.
- **Every published version must be signed.** The workflow refuses to publish an unsigned
  build for this reason. Pull request builds are not signed and are never published.

Deleting the certificate profile and making a new one is fine for updates as long as the
name stays the same, but avoid it unless there is a reason.

## If signing fails

- **403 or "Forbidden":** the login is missing the signer role, or the role was added in the
  last few minutes. Check **Access control (IAM)** on the signing account, wait a little and
  run the build again.
- **"Invalid client secret":** the secret ran out or was pasted wrong. Renew it as above.
- **The check after signing fails on the name:** the certificate's common name no longer
  matches `SIGN_PUBLISHER` in the workflow. Do not change `SIGN_PUBLISHER` to make it pass
  without reading the section above.
