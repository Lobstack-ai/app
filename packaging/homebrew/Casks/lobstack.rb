cask "lobstack" do
  version "0.11.20"
  sha256 "460b7104186b420f2fc6c08494c44e2a4c68595ac5ee24b1c82e925ecf355043"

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
