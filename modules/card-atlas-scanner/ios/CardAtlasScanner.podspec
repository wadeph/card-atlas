Pod::Spec.new do |s|
  s.name = 'CardAtlasScanner'
  s.version = '1.0.0'
  s.summary = 'On-device business card recognition for CardAtlas'
  s.description = 'Vision text and QR recognition with local perspective correction.'
  s.homepage = 'https://docs.expo.dev/modules/overview/'
  s.author = 'CardAtlas'
  s.license = { :type => 'UNLICENSED' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreGraphics', 'CoreImage', 'ImageIO', 'UniformTypeIdentifiers', 'Vision'
  s.source_files = '**/*.swift'
end
