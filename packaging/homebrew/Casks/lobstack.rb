cask "lobstack" do
  version "0.11.11"
  sha256 "57bd41b94a452a99fc15ebb41465878eeeeb976300c3dd88c5a0744c6c8133b1"

  # lob-bot is private, so the GitHub asset URL is a 404 for Homebrew.
  # `version=` pins lobstack.ai's download route to this one release.
  url "https://www.lobstack.ai/api/download/lob-bot?platform=macos&version=#{version}&asset=Lobstack_#{version}_aarch64.dmg&utm_source=homebrew"
  name "Lobstack"
  desc "Desktop home for your AI agents"
  homepage "https://www.lobstack.ai/"

  # The app updates itself (Settings › Updates).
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
