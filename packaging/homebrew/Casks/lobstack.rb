cask "lobstack" do
  version "0.11.25"
  sha256 "43b0c782319e901f539193828a72ac75d10febd6cc188ccaaf03479fe705c2f5"

  # Lobstack-ai/app is private, so the GitHub asset URL is a 404 for Homebrew.
  # `version=` pins lobstack.ai's download route to this one release.
  url "https://www.lobstack.ai/api/download/app?platform=macos&version=#{version}&asset=Lobstack_#{version}_aarch64.dmg&utm_source=homebrew"
  name "Lobstack"
  desc "AI agents on your computer that ask before they act"
  homepage "https://www.lobstack.ai/"

  # The app updates itself (Settings › About & Updates).
  auto_updates true
  depends_on arch: :arm64
  depends_on macos: ">= :catalina"

  app "Lobstack.app"

  zap trash: [
    "~/Library/Application Support/ai.lobstack.lobbot",
    "~/Library/Caches/ai.lobstack.lobbot",
    "~/Library/Preferences/ai.lobstack.lobbot.plist",
    "~/Library/Saved Application State/ai.lobstack.lobbot.savedState",
    "~/Library/WebKit/ai.lobstack.lobbot",
  ]
end
