#!/usr/bin/env ruby
# frozen_string_literal: true

# Locks a finished store build so the release run can keep it, and opens it again. This repository is public: anybody
# signed in to GitHub can download a run's artifacts, and a signed .ipa with its symbols isn't for anybody. The key is
# made from the App Store Connect API key's own private key, which only the release job has, so there is no extra
# secret to set up and no password to guess. AES-256-GCM: a changed or cut file doesn't open.
#
#   APP_STORE_CONNECT_KEY_CONTENT=… scripts/seal-build.rb seal Pantopus.ipa Pantopus.ipa.sealed
#   APP_STORE_CONNECT_KEY_CONTENT=… scripts/seal-build.rb open Pantopus.ipa.sealed Pantopus.ipa
require "openssl"

MAGIC = "PANTOPUS-BUILD-1"
IV_BYTES = 12
TAG_BYTES = 16
CHUNK = 4 * 1024 * 1024

# macOS's own Ruby carries LibreSSL, whose GCM doesn't work from Ruby: it would lock a build nobody can open.
abort "seal-build: needs a Ruby with OpenSSL, not #{OpenSSL::OPENSSL_LIBRARY_VERSION}" if OpenSSL::OPENSSL_LIBRARY_VERSION.start_with?("LibreSSL")

action, from, to = ARGV
abort "usage: seal-build.rb seal|open <from> <to>" unless %w[seal open].include?(action) && from && to
secret = ENV["APP_STORE_CONNECT_KEY_CONTENT"].to_s.gsub(/\s/, "")
abort "seal-build: APP_STORE_CONNECT_KEY_CONTENT is empty or too short to be a key" if secret.length < 100

cipher = OpenSSL::Cipher.new("aes-256-gcm")
action == "seal" ? cipher.encrypt : cipher.decrypt
cipher.key = OpenSSL::HMAC.digest("SHA256", secret, "pantopus ios store build, sealed for a retry, v1")

part = "#{to}.part"
begin
  File.open(from, "rb") do |input|
    File.open(part, "wb", 0o600) do |output|
      if action == "seal"
        output << MAGIC << cipher.random_iv
        cipher.auth_data = MAGIC
        while (chunk = input.read(CHUNK))
          output << cipher.update(chunk)
        end
        output << cipher.final << cipher.auth_tag(TAG_BYTES)
      else
        left = input.size - MAGIC.bytesize - IV_BYTES - TAG_BYTES
        abort "seal-build: #{from} is not a sealed build" unless left.positive? && input.read(MAGIC.bytesize) == MAGIC
        cipher.iv = input.read(IV_BYTES)
        input.seek(-TAG_BYTES, IO::SEEK_END)
        cipher.auth_tag = input.read(TAG_BYTES)
        cipher.auth_data = MAGIC
        input.seek(MAGIC.bytesize + IV_BYTES)
        while left.positive?
          chunk = input.read([CHUNK, left].min)
          left -= chunk.bytesize
          output << cipher.update(chunk)
        end
        output << cipher.final
      end
    end
  end
  File.rename(part, to)
rescue OpenSSL::Cipher::CipherError
  abort "seal-build: #{from} doesn't open: it is damaged, or was locked with another App Store Connect key"
ensure
  File.delete(part) if File.exist?(part)
end
puts "#{action == 'seal' ? 'Sealed' : 'Opened'} #{to} (#{File.size(to) / 1_048_576} MB)"
