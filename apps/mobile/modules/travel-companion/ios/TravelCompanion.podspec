require 'json'

app = JSON.parse(File.read(File.join(__dir__, '../../../package.json')))
Pod::Spec.new do |s|
  s.name = 'TravelCompanion'
  s.version = app['version']
  s.summary = 'Private travel information for the local Travel Budget client'
  s.homepage = 'https://budget.mhhung.com'
  s.license = { :type => 'Private' }
  s.author = 'Travel Budget'
  s.platforms = { :ios => '16.4' }
  s.source = { :path => '.' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PDFKit', 'ActivityKit', 'WidgetKit', 'UserNotifications'
  s.source_files = '**/*.swift'
end
