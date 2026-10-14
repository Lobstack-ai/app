cask "lobstack" do
  version "0.11.13"
  sha256 "c80681a4f2098931da387d643cc51bd3f9ed00bdcd3ed7788f52e15441699488"

  # Lobstack-ai/app is private, so the GitHub asset URL is a 404 for Homebrew.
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
