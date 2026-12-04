#!/usr/bin/env bash
set -u

/opt/python/bin/python /app/syllabus_extracting/web.py &
syllabus_pid=$!
node /app/src/server.ts &
planner_pid=$!

stop_services() {
  kill -TERM "$planner_pid" "$syllabus_pid" 2>/dev/null || true
  wait "$planner_pid" "$syllabus_pid" 2>/dev/null || true
}
trap 'stop_services; exit 0' TERM INT
wait -n "$planner_pid" "$syllabus_pid"
status=$?
stop_services
exit "$status"
