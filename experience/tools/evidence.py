"""Build read-only alarm windows and circuit summaries from the public gateway simulator."""

import json
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from circuit_diagnostics import MEASURES_USED, _summarize
from experience.tools.replay import PROJECTS, _write
from feeder_review import CIRCUITS, DAY, EVENT_LIMIT, _statistics
from gateway.model import bound_values, sampled_values


def alarm_windows(frame, events):
    """The alarm is a fictional case. Record its model window without forcing a fault."""
    points = {point["id"]: point for point in frame["points"]}
    bindings = frame["site"].get("bindings")
    gateway = frame["delivery"]["gatewayId"]
    results = {}
    for event in events:
        key = event["pointId"]
        point = points[key]
        channel = point.get("gatewayId", gateway)
        # Store the triggering device plus diagram inputs on the same gateway.
        ids = [p for p, descriptor in points.items()
               if descriptor.get("gatewayId", gateway) == channel and
               (p.partition(".")[0] == key.partition(".")[0] or
                p.endswith((".p", ".s", ".u", ".kva", ".uab")))]
        start = event["start"] - 120_000
        end = event["start"] + 300_000
        if end > frame["timestamp"]:
            raise ValueError("告警留档不能包含回放起点之后的读数")
        readings = []
        for at in range(start, end + 1, 10_000):
            values = bound_values(at, bindings) if bindings else sampled_values(at, "normal")
            readings.append([at, [values[p] for p in ids]])
        results[event["id"]] = dict(point=key, gatewayId=channel, ids=ids, readings=readings)
    return results


def circuit_reports(frame):
    """Use the platform integrators, with a five-minute sampling cadence for this archive."""
    now = frame["timestamp"]
    step = 300_000
    points = {point["id"]: point for point in frame["points"]}
    ids = [p for p in points if p.partition(".")[0] in CIRCUITS and
           (p.partition(".")[2] in MEASURES_USED or p == CIRCUITS[p.partition(".")[0]][1])]
    columns = {key: {} for key in ids}
    for at in range(now - 7 * DAY, now + 1, step):
        values = sampled_values(at, "normal")
        for key in ids:
            columns[key][at] = values[key]
    reports = {}
    for days in (1, 7):
        start = now - days * DAY
        common = dict(generatedAt=now, start=start, end=now, days=days, template=True, partial=False)
        devices, events, diagnostics = [], [], {}
        for device, (parent, voltage) in CIRCUITS.items():
            switch = device + ".s"
            if voltage not in columns and switch not in columns:
                continue
            voltage = voltage if voltage in columns else None
            switch = switch if switch in columns else None
            info = dict(name=points[voltage or switch]["device"], source="simulation", stale=False,
                        gatewayId=frame["delivery"]["gatewayId"], lastReceivedAt=frame["delivery"]["lastReceivedAt"])
            row = dict(**info, id=device, parent=parent, voltagePoint=voltage, switchPoint=switch,
                       unit=points[voltage]["unit"] if voltage else "",
                       voltage=columns[voltage][now] if voltage else None, voltageTime=now if voltage else None,
                       switchState=columns[switch][now] if switch else None, switchTime=now if switch else None,
                       opens=0, closes=0, outages=0, outageMs=0, observedMs=0,
                       coverage=None, reliability=None, backfillCount=0)
            metrics, switching, transformer = [], None, None
            for key, column in columns.items():
                if not key.startswith(device + "."):
                    continue
                series = {at: value for at, value in column.items() if at >= start}
                if key in (voltage, switch):
                    stats, changes, _ = _statistics(device, key, series, set(), start, [], step)
                    row.update(stats)
                    events.extend(changes)
                metric = _summarize(key, series, set(), start, [], step, days * DAY)
                metric.update(current=column[now], sampleAt=now, stale=False)
                if key == switch:
                    switching = metric
                else:
                    if key in ("in1.kva", "hv-t1.kva"):
                        transformer = key
                    metric.update(label=points[key]["name"], unit=points[key]["unit"])
                    metrics.append(metric)
            if voltage:
                observed = row["observedMs"]
                row["coverage"] = 100 * observed / (days * DAY)
                if observed:
                    row["reliability"] = 100 * (observed - row["outageMs"]) / observed
            devices.append(row)
            diagnostics[device] = dict(**common, **info, device=device, metrics=metrics,
                                       switching=switching, transformerPoint=transformer)
        events.sort(key=lambda event: event["start"], reverse=True)
        report = dict(**common, devices=devices, events=events[:EVENT_LIMIT], truncated=len(events) > EVENT_LIMIT)
        reports[str(days)] = dict(report=report, diagnostics=diagnostics)
    return reports


def export_evidence(output):
    for site in PROJECTS:
        frame = json.loads((output / f"{site}.json").read_bytes())["telemetry"]
        if frame["source"] != "simulation" or frame["delivery"]["mode"] != "simulation":
            raise ValueError("仅支持仿真网关快照")
        events = json.loads((output / f"{site}-activity.json").read_bytes())["events"]
        _write(output / f"{site}-captures.json", alarm_windows(frame, events))
        if site in ("enterprise", "power"):
            _write(output / f"{site}-circuits.json", circuit_reports(frame))


if __name__ == "__main__":
    export_evidence(Path(sys.argv[1]))
