#!/bin/bash
# Double-click this file on the Mac to update the Cab Books iPhone and Android apps from GitHub
# (copied from Taxi Knowledge). It never edits the iPhone subscription: it only runs
# `npm run sync:apps`, which ends with the iPhone subscription check.
# The apps open the live website (cabbooks.allblacktaxis.co.uk), so everyday changes reach them
# without this. Run it only for a new App Store / Google Play release.

cd "$(dirname "$0")" || exit 1

finish() {
  echo
  read -r -p "Press Enter to close this window." _
  exit "${1:-0}"
}

stop() {
  echo
  echo "STOPPED: $1"
  echo "Nothing was sent to the App Store or Google Play."
  echo "Copy this window's text to Claude if you are not sure what to do."
  finish 1
}

echo "=== Update the Cab Books apps ==="
echo

command -v git >/dev/null 2>&1 || stop "git is not installed. Install Xcode from the App Store, open it once, then try again."
command -v npm >/dev/null 2>&1 || stop "Node.js is not installed. Install the LTS version from https://nodejs.org, then try again."
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || stop "This folder is not connected to GitHub (it is not a git clone)."

# Version/build numbers raised in Xcode or Android Studio live in these files.
# They are carried over the update; any other local change stops the script.
version_files="ios/App/App.xcodeproj/project.pbxproj android/app/build.gradle"
other_changes="$(git status --porcelain --untracked-files=no -- . | awk '{print $2}' | grep -v -e 'app/ios/App/App.xcodeproj/project.pbxproj$' -e 'app/android/app/build.gradle$')"
if [ -n "$other_changes" ]; then
  echo "These files have been changed on this Mac and not saved to GitHub:"
  echo "$other_changes"
  stop "Local changes would be overwritten. Ask Claude what to do with them."
fi
carried_versions=""
if [ -n "$(git status --porcelain --untracked-files=no -- $version_files)" ]; then
  git stash push --quiet -m "app version numbers (Update apps)" -- $version_files \
    || stop "Could not set aside the app version numbers."
  carried_versions="yes"
fi

echo "Getting the latest from GitHub (main)..."
git checkout main >/dev/null 2>&1 || stop "Could not switch to main."
git pull --ff-only origin main || stop "Could not update from GitHub. Check the internet connection."
if [ -n "$carried_versions" ]; then
  git stash pop --quiet || stop "Could not put back your app version numbers. They are saved in 'git stash'; ask Claude."
  echo "Kept your app version numbers from Xcode / Android Studio."
fi

echo
echo "Installing tools (first time can take a minute)..."
npm ci --no-audit --no-fund || stop "Installing the tools failed."

echo
echo "Syncing both apps and checking the iPhone subscription..."
npm run sync:apps || stop "The sync or the iPhone subscription check FAILED. Do not build the iPhone app."

echo
echo "Opening Xcode and Android Studio..."
npx cap open ios || echo "Could not open Xcode automatically. Open app/ios/App/App.xcodeproj yourself."
npx cap open android || echo "Could not open Android Studio automatically. Open the app/android folder in Android Studio yourself."

echo
echo "DONE."
echo "  Xcode:          press Play to test. To release: raise the version, then Product > Archive."
echo "  Android Studio: press Play to test. To release: raise the version, then Build > Generate Signed App Bundle."
finish 0
