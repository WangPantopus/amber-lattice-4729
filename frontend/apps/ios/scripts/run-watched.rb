#!/usr/bin/env ruby
# frozen_string_literal: true

# Runs a command and stops it when it has printed nothing for too long, so a release that hangs ends in minutes with
# a clear message and its log, not hours later at the job's time limit (ios-v3.0.0 sat at "Signing Pantopus.app" for
# 105 minutes on December 27, 2026).
#
#   scripts/run-watched.rb --quiet-minutes 15 --name "The build" -- bundle exec fastlane store_build
#
# Exits with the command's own code, or 124 after stopping it.
require "open3"
require "optparse"

quiet_minutes = nil
name = "The command"
OptionParser.new do |o|
  o.on("--quiet-minutes N", Float) { |v| quiet_minutes = v }
  o.on("--name NAME") { |v| name = v }
end.parse!(ARGV)
abort "usage: run-watched.rb --quiet-minutes N [--name NAME] -- command…" if quiet_minutes.nil? || quiet_minutes <= 0 || ARGV.empty?

# [pid, seconds or clock time running, program] of everything the command started. fastlane runs xcodebuild in a
# session of its own, so its process group wouldn't include it. Program names only: arguments can hold a password.
def started_by(root)
  rows = `ps -axo pid=,ppid=,etime=,comm=`.lines.map { |l| l.strip.split(/\s+/, 4) }
  children = rows.group_by { |r| r[1].to_i }
  found = []
  queue = [root]
  until queue.empty?
    (children[queue.shift] || []).each do |pid, _, time, program|
      found << [pid.to_i, time, File.basename(program.to_s)]
      queue << pid.to_i
    end
  end
  found
end

def signal(name, pids)
  pids.each do |pid|
    Process.kill(name, pid)
  rescue Errno::ESRCH, Errno::EPERM
    nil
  end
end

def stop(root)
  pids = started_by(root).map(&:first) << root
  signal("TERM", pids)
  sleep 5
  signal("KILL", pids | started_by(root).map(&:first))
end

$stdout.sync = true
Open3.popen2e(*ARGV) do |input, output, waiter|
  input.close
  # GitHub stops a step (its own time limit, or Cancel) with a signal to this script only.
  %w[INT TERM].each do |s|
    trap(s) do
      signal("TERM", started_by(waiter.pid).map(&:first) << waiter.pid)
      exit!(130)
    end
  end

  loop do
    if output.wait_readable(quiet_minutes * 60).nil?
      running = started_by(waiter.pid)
      puts "", "Running when it was stopped (process, time, program):"
      running.each { |pid, time, program| puts "  #{pid}  #{time}  #{program}" }
      limit = quiet_minutes == quiet_minutes.to_i ? quiet_minutes.to_i : quiet_minutes
      last = running.last ? " It was in #{running.last[2]}." : ""
      puts "::error title=#{name} hung::#{name} printed nothing for #{limit} minutes, so it was stopped.#{last}"
      stop(waiter.pid)
      exit 124
    end
    begin
      print output.read_nonblock(65_536)
    rescue IO::WaitReadable
      next
    rescue EOFError
      break
    end
  end
  status = waiter.value
  exit(status.exitstatus || 128 + status.termsig.to_i)
end
