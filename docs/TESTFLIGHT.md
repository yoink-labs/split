# TestFlight

Split is listed under Undrift LLC in App Store Connect. The bundle is `com.yoinklabs.split`, team `64PUT29XZ8`, App Store Connect app `6836072005`. The 0.8.0 build 10 adds Splitwise import and free currency conversion and is distributed to Yoink Internal and, after external beta review, Public Beta. The 0.7.1 UI consistency build is 9, distributed to Yoink Internal only. The 0.7 release uses build 8. It follows the member drill-down release 0.6.0 (7) and the 0.4 build 5. It adds the Splitwise-parity dashboard, friends, comments and likes, search, insights charts, Liquid Glass surfaces, the iPhone Duo layouts and receipt claimant chips on top of member statements and the web client.

[Public Beta](https://testflight.apple.com/join/YX8W6bCx) · [Live build and beta review status](https://appstoreconnect.apple.com/apps/6836072005/testflight/ios)

Yoink Internal has access to all uploaded builds. Public Beta uses external beta review. A public-link installation depends on Apple approving an eligible build. Build 0.1.0 (2) was the preceding MVP. Both versions use the same Split Worker, bundle and shared Yoink sign-in.

## Automatic builds (GitHub Actions)

Every push to `main` runs `.github/workflows/testflight.yml`, which calls the shared `yoink-labs/.github` workflow on the Mac Studio runner. It runs `xcodegen generate`, sets the build number to one above the highest build in App Store Connect (so 18 after the manual 17; nothing is committed), keeps `MARKETING_VERSION`, archives with automatic signing and the Undrift API key, uploads, and adds the build to **Yoink Internal** and **Public Beta** (TestFlight beta review only). Docs, `web/`, `worker/` and `cli/` changes don’t build; `[skip testflight]` in a commit message skips one push. Details: `.agents/skills/yoink-labs/SKILL.md` -> TestFlight.

## Xcode Cloud (not used)

Once enabled, every push to `main` starts the Xcode Cloud workflow **TestFlight (main)**. It archives the `Split` scheme with Xcode 27.2 (App Store eligible) and its TestFlight Internal Testing post-action adds the build to **Yoink Internal**. The workflow never submits for App Store review or external beta review. Both stay manual in App Store Connect.

- [`ci_scripts/ci_post_clone.sh`](../ci_scripts/ci_post_clone.sh) installs XcodeGen and runs `xcodegen generate`, because `project.yml` is the source of truth and the project must match it.
- **Build numbers go up automatically.** Xcode Cloud stamps `CFBundleVersion` with its own build number, `CI_BUILD_NUMBER`, when it exports, overriding the project value. Manual builds use numbers through 17, so Split's Xcode Cloud **Next Build Number** must be set to 18. That is the offset. The post-clone script writes `CI_BUILD_NUMBER` into `CURRENT_PROJECT_VERSION` so the archive agrees. It fails the build if the number is 17 or lower rather than produce an upload TestFlight would reject. The committed `'17'` is only the local fallback. Xcode Cloud is not yet enabled for Split (the one-time setup below has not been done), so builds still go up by hand: bump `CURRENT_PROJECT_VERSION` and `LAST_MANUAL_BUILD` in `ci_scripts/ci_post_clone.sh` together in the release PR.
- `MARKETING_VERSION` in `project.yml` is still bumped by hand in the release PR when the version changes.
- [`scripts/create-xcode-cloud-workflow.sh`](../scripts/create-xcode-cloud-workflow.sh) creates or updates the workflow through the App Store Connect API (`asc`). The API cannot create the Xcode Cloud product or set the TestFlight post-action, so those two steps happen once in Xcode and App Store Connect.

One-time setup (Admin or App Manager):

1. In Xcode 27.2, open `Split.xcodeproj` (run `xcodegen generate` first), choose **Integrate → Create Workflow…**, select the **Split** app, and grant Xcode Cloud access to the `yoink-labs/split` GitHub repository when asked. Finish the onboarding with any workflow; the script replaces it.
2. In App Store Connect → Split → **Xcode Cloud → Settings → Build Number**, click **Edit** next to *Next Build Number* and set it to one above the latest TestFlight build (**18** after the manual build 17).
3. Run `scripts/create-xcode-cloud-workflow.sh`, then delete any onboarding workflow you no longer want.
4. In App Store Connect → Split → **Xcode Cloud → Manage Workflows → TestFlight (main)**, add a **Post-Action → TestFlight Internal Testing** for the *Archive - iOS* action. Select **Yoink Internal** and save. Do not add *TestFlight External Testing* or any App Store post-action.

## Manual build (fallback)

Use this only when Xcode Cloud is unavailable. Take the build number from App Store Connect (one above the latest, including Xcode Cloud builds) and commit the release build number and Xcode Cloud floor together before archiving from merged main.

Install Xcode 27.2 with the iOS 27 SDK, XcodeGen and the App Store Connect CLI. The archive script defaults to `/Applications/Xcode-27.app/Contents/Developer`. Set `DEVELOPER_DIR` to the chosen Xcode 27 installation if it lives elsewhere. The script selects the device SDK explicitly. Split still deploys to iOS 18.0.

Use the authorized ASC profile and the existing Undrift distribution identity in the macOS keychain.

```sh
scripts/archive-release.sh
mkdir -p .ade/tmp
asc --profile default profiles download --id FZ2S8RH4U3 --output .ade/tmp/Split.mobileprovision
scripts/package-release.sh
```

The packaging script prints the app's `DTSDKName` and `DTXcode` and requires an iOS 27 device SDK and Xcode 27 before signing. For Xcode 27.2, expect `iphoneos27.2` and `2720`. It also checks the profile’s bundle ID, team and expiry and verifies the signature before creating the IPA.

## API key / automatic signing fallback

Use this when `asc --profile default` is not set up (`asc auth status` lists the profiles) or the `iPhone Distribution: Undrift LLC (64PUT29XZ8)` identity is missing from the keychain (`security find-identity -v -p codesigning`). Xcode signs in the cloud with the shared App Store Connect API key instead of a local certificate and profile.

- **Key:** ID `QUC787P3AH`, issuer `50bc5a89-eed6-447b-9d44-7f35e6c8fea7`, file `AuthKey_QUC787P3AH.p8`. It usually lives in `~/.appstoreconnect/private_keys/`, which altool also searches, along with `~/private_keys`, `~/.private_keys` and `./private_keys`. Check that it exists with `ls`, never `cat`. If it is missing, run `daex secrets request`. Never commit the `.p8`, a profile or `ExportOptions.plist` secrets.
- **Check the key can see Split before using it.** With `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_PRIVATE_KEY_PATH` set, `asc apps list --output json` must include `6836072005` (`com.yoinklabs.split`). The key must belong to the Undrift LLC team (`64PUT29XZ8`) with the Admin or App Manager role. `QUC787P3AH` ("Yoink ADE Admin", Admin) belongs to Undrift LLC with issuer `50bc5a89-eed6-447b-9d44-7f35e6c8fea7` and does see Split (checked 2026-11-29). An earlier "cannot see Split" result came from the `asc` CLI ignoring the env vars and using its default `ade` profile (WRRA7YU7RA, arul’s personal team), so always pass the key ID, issuer and key path explicitly.
- **Xcode:** set `DEVELOPER_DIR` to the Xcode 27 install. On the Mac Studio that is `/Applications/Xcode.app/Contents/Developer`, not the scripts' default `Xcode-27.app`. `xcodebuild -version` must report 27.x and `xcodebuild -version -sdk iphoneos SDKVersion` 27.x.

1. Bump `CURRENT_PROJECT_VERSION` in `project.yml` and `LAST_MANUAL_BUILD` in `ci_scripts/ci_post_clone.sh` together. Use one above the latest build in App Store Connect. Commit on merged `main`, then run `xcodegen generate`.
2. Archive with automatic signing:

   ```sh
   ASC_KEY_PATH=~/.appstoreconnect/private_keys/AuthKey_QUC787P3AH.p8
   ASC_AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH"
     -authenticationKeyID QUC787P3AH -authenticationKeyIssuerID 50bc5a89-eed6-447b-9d44-7f35e6c8fea7)
   xcodebuild archive -project Split.xcodeproj -scheme Split -configuration Release \
     -sdk iphoneos -destination 'generic/platform=iOS' \
     -archivePath .ade/build/Split.xcarchive "${ASC_AUTH[@]}" \
     DEVELOPMENT_TEAM=64PUT29XZ8 CODE_SIGN_STYLE=Automatic
   ```

3. Write a throwaway `ExportOptions.plist` outside the repo (for example in `.ade/tmp/`) with `method` `app-store-connect`, `destination` `upload`, `teamID` `64PUT29XZ8` and `signingStyle` `automatic`. Export, which also uploads:

   ```sh
   xcodebuild -exportArchive -archivePath .ade/build/Split.xcarchive \
     -exportPath .ade/build/export -exportOptionsPlist .ade/tmp/ExportOptions.plist "${ASC_AUTH[@]}"
   ```

   With `destination` `export` you get `.ade/build/export/Split.ipa` instead. Upload it with `xcrun altool --upload-app -f .ade/build/export/Split.ipa -t ios --apiKey QUC787P3AH --apiIssuer 50bc5a89-eed6-447b-9d44-7f35e6c8fea7`. `notarytool` is not the TestFlight upload tool.
4. This path does not assign a group. When processing finishes, add the build to **Yoink Internal** only (group `6949ab6e-b7d2-4245-9a72-8a095832113f`) in [TestFlight](https://appstoreconnect.apple.com/apps/6836072005/testflight/ios). Then check the release mailbox for ITMS-90725.

Never submit for App Store review. The GitHub Actions pipeline submits each build for TestFlight beta review in Public Beta (arul’s call, 2026-11-29); don’t do that by hand. Leave Xcode Cloud off so builds don’t double up.

## Distribute

After the release PR lands, set `SPLIT_IPA` to the path printed by the packaging script. Upload the IPA and wait for processing. The upload script rechecks the IPA’s SDK metadata and targets Yoink Internal only.

```sh
scripts/upload-release.sh "${SPLIT_IPA:?Set SPLIT_IPA to the packaged IPA path}"
```

In App Store Connect, confirm that the same version and build finished processing and appears in Yoink Internal. Record the SDK metadata from packaging and check the release mailbox for ITMS-90725 once processing completes. For the public beta, assign the build to Public Beta, set What to Test notes, and submit it for Beta App Review.

## QA

Start with the standard email signup and verification flow. For repeat cross-account checks, run `scripts/qa/clerk-ticket.mjs alex` or `maya` through `ade secrets exec --env CLERK_SECRET_KEY`. It checks the tagged QA identity before issuing a five-minute sign-in ticket in ignored, owner-only lane storage. The Debug launch argument `-splitQATicketFile` accepts the file path. Release omits this hook.

The [usability audit](USABILITY.md) records the baseline and [the gallery](../screenshots/README.md) shows the revised UI.

## App Store listing

For the next public App Store release, set the English App Store Connect name to **Split** and the subtitle to **Split expenses** under App Information. Keep the existing bundle ID and app icon.
