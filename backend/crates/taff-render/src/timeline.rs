// TABLE AI light tokens: ink, primary gold, error, outline and surface containers.
// Source: apps/web/src/styles/tokens.css, matching designed.rs.
use crate::{escape, palette_svg};
use chrono::{Datelike, NaiveDate};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::OnceLock};

pub const VERSION: &str = "timeline-1";
const MAX_ROWS: usize = 60;

pub struct TimelineLabels<'a> {
    pub title: &'a str,
    pub subtitle: &'a str,
    pub today: &'a str,
    pub footer: &'a str,
    pub more: &'a dyn Fn(usize) -> String,
    pub date: &'a dyn Fn(&str) -> String,
}

pub struct TimelinePhase<'a> {
    pub name: &'a str,
    pub start: &'a str,
    pub end: &'a str,
}

#[derive(Deserialize)]
struct TimelineSource<'a> {
    today: &'a str,
    #[serde(borrow)]
    items: Vec<TimelineItem<'a>>,
    #[serde(borrow)]
    dependencies: Vec<TimelineLink<'a>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimelineItem<'a> {
    kind: &'a str,
    id: &'a str,
    title: &'a str,
    start: &'a str,
    end: &'a str,
    forecast_end: &'a str,
    progress: u64,
    depth: u64,
    critical: bool,
    blocked: bool,
}

#[derive(Deserialize)]
struct TimelineLink<'a> {
    #[serde(borrow)]
    from: TimelineItemKey<'a>,
    #[serde(borrow)]
    to: TimelineItemKey<'a>,
    conflict: bool,
}

#[derive(Deserialize)]
struct TimelineItemKey<'a> {
    kind: &'a str,
    id: &'a str,
}

fn day(civil: &str) -> Result<i32, &'static str> {
    let date = NaiveDate::parse_from_str(civil, "%Y-%m-%d").map_err(|_| "invalid_input")?;
    if civil.len() != 10 || civil != date.to_string() {
        return Err("invalid_input");
    }
    Ok(date.num_days_from_ce())
}

fn row_y(index: usize) -> usize {
    194 + index * 52
}

/// Port of the shared timeline layout. Phase spans follow items in screen order.
pub fn build_timeline_layout(
    timeline: &Value,
    locale: &str,
    labels: &TimelineLabels<'_>,
    content_hash: &str,
    phases: &[TimelinePhase<'_>],
) -> Result<Value, &'static str> {
    let source = TimelineSource::deserialize(timeline).map_err(|_| "invalid_input")?;
    let today = day(source.today)?;
    let mut first = today;
    let mut last = today;
    let items = &source.items[..source.items.len().min(MAX_ROWS)];
    let phases_shown = &phases[..phases.len().min(MAX_ROWS - items.len())];
    let mut item_dates = Vec::with_capacity(items.len());
    for item in items {
        let (start, end, forecast) = (day(item.start)?, day(item.end)?, day(item.forecast_end)?);
        first = first.min(start);
        last = last.max(end).max(forecast);
        item_dates.push((start, end, forecast));
    }
    let mut phase_dates = Vec::with_capacity(phases_shown.len());
    for phase in phases_shown {
        let (start, end) = (day(phase.start)?, day(phase.end)?);
        if start > end {
            return Err("invalid_input");
        }
        first = first.min(start);
        last = last.max(end);
        phase_dates.push((start, end));
    }
    let origin = first - 1;
    let span = last - first + 3;
    let x = |value: f64| 440.0 + ((value - f64::from(origin)) / f64::from(span)) * 1096.0;
    let rows: Vec<_> = items
        .iter()
        .zip(item_dates)
        .enumerate()
        .map(|(index, (item, (start, end, forecast)))| {
            let mut units = 0;
            let title: String = item
                .title
                .chars()
                .take_while(|character| {
                    units += character.len_utf16();
                    units <= 220
                })
                .collect();
            json!({
                "kind": item.kind, "title": title, "y": row_y(index),
                "x": x(f64::from(start + i32::from(item.kind == "milestone"))),
                "endX": x(f64::from(end + 1)),
                "forecastX": x(f64::from(end.max(forecast) + 1)),
                "progress": item.progress.min(100), "depth": item.depth.min(8),
                "critical": item.critical, "blocked": item.blocked,
            })
        })
        .collect();
    let indices: HashMap<_, _> = items
        .iter()
        .enumerate()
        .map(|(index, item)| ((item.kind, item.id), index))
        .collect();
    let dependencies: Vec<_> = source
        .dependencies
        .iter()
        .filter_map(|link| {
            let from = indices.get(&(link.from.kind, link.from.id))?;
            let to = indices.get(&(link.to.kind, link.to.id))?;
            Some(json!({ "from": from, "to": to, "conflict": link.conflict }))
        })
        .take(MAX_ROWS * MAX_ROWS)
        .collect();
    let tick_count = span.min(7);
    let ticks: Vec<_> = (0..tick_count)
        .map(|index| {
            let value =
                origin + (f64::from(index * (span - 1)) / f64::from(tick_count - 1)).round() as i32;
            let civil = NaiveDate::from_num_days_from_ce_opt(value)
                .unwrap()
                .to_string();
            json!({ "x": x(f64::from(value)), "label": (labels.date)(&civil) })
        })
        .collect();
    let shown = items.len() + phases_shown.len();
    let hidden = source.items.len() + phases.len() - shown;
    let mut layout = json!({
        "locale": locale, "width": 1600, "height": (280 + shown * 52).max(320),
        "title": labels.title, "subtitle": labels.subtitle, "todayLabel": labels.today,
        "todayX": x(f64::from(today) + 0.5), "ticks": ticks, "rows": rows,
        "dependencies": dependencies, "more": (hidden > 0).then(|| (labels.more)(hidden)),
        "footer": { "text": labels.footer, "hashFull": content_hash },
    });
    if !phases_shown.is_empty() {
        layout["phaseSpans"] = Value::Array(
            phases_shown
                .iter()
                .zip(phase_dates)
                .enumerate()
                .map(|(index, (phase, (start, end)))| json!({
                    "name": phase.name, "range": format!("{} – {}", (labels.date)(phase.start), (labels.date)(phase.end)),
                    "y": row_y(items.len() + index), "x": x(f64::from(start)), "endX": x(f64::from(end + 1)),
                }))
                .collect(),
        );
    }
    Ok(layout)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    kind: String,
    title: String,
    y: f64,
    x: f64,
    end_x: f64,
    forecast_x: f64,
    progress: f64,
    depth: f64,
    critical: bool,
    blocked: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PhaseSpan {
    name: String,
    range: String,
    y: f64,
    x: f64,
    end_x: f64,
}
#[derive(Deserialize)]
struct Tick {
    x: f64,
    label: String,
}
#[derive(Deserialize)]
struct Dependency {
    from: usize,
    to: usize,
    conflict: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Footer {
    text: String,
    hash_full: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Layout {
    locale: String,
    height: u32,
    title: String,
    subtitle: String,
    today_label: String,
    today_x: f64,
    ticks: Vec<Tick>,
    rows: Vec<Row>,
    #[serde(default)]
    phase_spans: Vec<PhaseSpan>,
    dependencies: Vec<Dependency>,
    more: Option<String>,
    footer: Footer,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Watermark {
    text: String,
    content_hash: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    layout: Layout,
    watermark: Watermark,
    content_hash: String,
}
fn text(svg: &mut String, x: f64, y: f64, size: u32, value: &str) {
    svg.push_str(&format!(
        r#"<text x="{x}" y="{y}" font-size="{size}">{}</text>"#,
        escape(value)
    ));
}
// A width budget measured conservatively in half-em units also handles user CJK names.
pub(crate) fn clipped(value: &str, units: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for ch in value.chars() {
        used += if ch.is_ascii() && !"WMwm@#%&".contains(ch) {
            1
        } else {
            2
        };
        if used > units {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

pub fn render_timeline(input: &Value) -> Result<Vec<u8>, &'static str> {
    static VALIDATOR: OnceLock<jsonschema::Validator> = OnceLock::new();
    let validator = VALIDATOR.get_or_init(|| {
        jsonschema::validator_for(
            &serde_json::from_str::<Value>(include_str!(
                "../../../../packages/schemas/generated/timeline-image.json"
            ))
            .unwrap(),
        )
        .unwrap()
    });
    if !validator.is_valid(input) {
        return Err("invalid_input");
    }
    let input: Input = serde_json::from_value(input.clone()).map_err(|_| "invalid_input")?;
    let l = &input.layout;
    if input.content_hash != input.watermark.content_hash
        || input.content_hash != l.footer.hash_full
        || l.rows.iter().any(|r| {
            r.x < 440.0
                || r.end_x < r.x
                || r.forecast_x < r.end_x
                || r.y < 194.0
                || r.y + 26.0 > f64::from(l.height) - 86.0
        })
        || l.dependencies
            .iter()
            .any(|d| d.from >= l.rows.len() || d.to >= l.rows.len())
        || l.rows.len() + l.phase_spans.len() > MAX_ROWS
        || l.phase_spans.iter().enumerate().any(|(index, span)| {
            span.x < 440.0
                || span.end_x <= span.x
                || span.y != row_y(l.rows.len() + index) as f64
                || span.y + 26.0 > f64::from(l.height) - 86.0
        })
    {
        return Err("invalid_input");
    }
    let family = if l.locale == "zh-CN" {
        "Manrope, Noto Sans SC, Noto Sans TC"
    } else {
        "Manrope, Noto Sans TC, Noto Sans SC"
    };
    let mut svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="{}"><rect width="1600" height="{}" fill="#ffffff"/><g font-family="{family}" fill="#1b1b1d"><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M0 0L6 3L0 6" fill="#44474c"/></marker></defs>"##,
        l.height, l.height
    );
    text(&mut svg, 48.0, 58.0, 32, &clipped(&l.title, 86));
    text(&mut svg, 48.0, 94.0, 20, &clipped(&l.subtitle, 130));
    for tick in &l.ticks {
        svg.push_str(&format!(
            r##"<path d="M{} 150V{}" stroke="#e4e2e3"/>"##,
            tick.x,
            l.height - 100
        ));
        text(
            &mut svg,
            tick.x.min(1430.0),
            140.0,
            16,
            &clipped(&tick.label, 14),
        );
    }
    for r in &l.rows {
        svg.push_str(&format!(
            r##"<path d="M48 {}H1552" stroke="#f5f3f4"/>"##,
            r.y + 26.0
        ));
        text(
            &mut svg,
            48.0 + r.depth * 12.0,
            r.y + 7.0,
            20,
            &clipped(&r.title, 32 - r.depth as usize),
        );
        let color = if r.blocked || r.critical {
            "#ba1a1a"
        } else {
            "#a88b52"
        };
        if r.forecast_x > r.end_x {
            svg.push_str(&format!(r##"<path d="M{} {}H{}" stroke="#ba1a1a" stroke-width="8" stroke-dasharray="5 4"/>"##, r.end_x, r.y, r.forecast_x));
        }
        if r.kind == "milestone" {
            svg.push_str(&format!(
                r##"<path d="M{} {}l10 10 -10 10 -10 -10z" fill="{color}"/>"##,
                r.x,
                r.y - 10.0
            ));
        } else {
            let width = (r.end_x - r.x).max(1.0);
            svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{width}" height="22" rx="4" fill="{color}" opacity="0.3"/><rect x="{}" y="{}" width="{}" height="22" rx="4" fill="{color}"/>"##, r.x, r.y - 11.0, r.x, r.y - 11.0, width * r.progress / 100.0));
        }
    }
    for span in &l.phase_spans {
        svg.push_str(&format!(
            r##"<path d="M48 {}H1552" stroke="#f5f3f4"/><rect x="{}" y="{}" width="{}" height="14" rx="3" fill="#3c4759" stroke="#bbc7dd"/>"##,
            span.y + 26.0,
            span.x,
            span.y - 7.0,
            span.end_x - span.x,
        ));
        text(&mut svg, 48.0, span.y - 2.0, 20, &clipped(&span.name, 32));
        text(&mut svg, 48.0, span.y + 17.0, 14, &clipped(&span.range, 44));
    }
    for d in &l.dependencies {
        let from = &l.rows[d.from];
        let to = &l.rows[d.to];
        let color = if d.conflict { "#ba1a1a" } else { "#44474c" };
        // Route backward links in the gap between rows, retaining finish-to-start direction.
        let mid = to.y + if to.y >= from.y { -26.0 } else { 26.0 };
        svg.push_str(&format!(r##"<path d="M{} {}H{}V{mid}H{}V{}H{}" stroke="{color}" fill="none" stroke-width="1.5" marker-end="url(#arrow)"/>"##, from.end_x, from.y, from.end_x + 8.0, to.x - 8.0, to.y, to.x));
    }
    svg.push_str(&format!(
        r##"<path d="M{} 152V{}" stroke="#ba1a1a" stroke-dasharray="6 4"/>"##,
        l.today_x,
        l.height - 100
    ));
    text(
        &mut svg,
        l.today_x.min(1450.0),
        172.0,
        16,
        &clipped(&l.today_label, 16),
    );
    if let Some(more) = &l.more {
        text(&mut svg, 48.0, f64::from(l.height) - 85.0, 18, more);
    }
    text(
        &mut svg,
        48.0,
        f64::from(l.height) - 54.0,
        18,
        &clipped(&l.footer.text, 140),
    );
    text(
        &mut svg,
        48.0,
        f64::from(l.height) - 25.0,
        14,
        &l.footer.hash_full,
    );
    for y in (220..l.height).step_by(360) {
        svg.push_str(&format!(r##"<text x="420" y="{y}" transform="rotate(-18 420 {y})" opacity="0.10" font-size="24">{}</text>"##, escape(&clipped(&input.watermark.text, 110))));
    }
    svg.push_str("</g></svg>");
    palette_svg(&svg, 1600, l.height, &input.content_hash)
}
