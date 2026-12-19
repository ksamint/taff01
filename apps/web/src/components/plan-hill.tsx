"use client";

// Hill chart on the project timeline (plan 0005 T5, spec planning-time.md
// PT-5). Each phase and parent task is a dot on the hill: the left half while
// the work is still being figured out, the right half while it is being done.
// Its editors record a new position; every move is kept, and a dot whose two
// latest positions are the same is flagged as not moved.
import "../styles/plan-hill.css";

import {
  type HillTarget,
  hillTargetSchema,
  projectHillSchema,
} from "@taff/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorKey, request } from "../lib/api";
import { Button } from "./ui/button";

const WIDTH = 400;
const BASE = 104;
const RISE = 80;
const PAD = 16;
const x = (position: number) => PAD + (position / 100) * (WIDTH - PAD * 2);
const y = (position: number) =>
  BASE - RISE * Math.sin((Math.PI * position) / 100);
const CURVE = Array.from({ length: 51 }, (_, i) => i * 2)
  .map((p, i) => `${i === 0 ? "M" : "L"}${x(p).toFixed(1)} ${y(p).toFixed(1)}`)
  .join(" ");

export const hillKey = (projectId: string) => ["hill", projectId] as const;

export function PlanHill({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const heading = useId();
  const hill = useQuery({
    queryKey: hillKey(projectId),
    retry: false,
    queryFn: async () =>
      projectHillSchema.parse(
        await request(
          `/api/hill-points?projectId=${encodeURIComponent(projectId)}`,
        ),
      ),
  });
  if (!hill.data || hill.data.targets.length === 0) return null;
  const targets = hill.data.targets;
  return (
    <section
      className="plan-hill"
      aria-labelledby={heading}
      data-testid="plan-hill"
    >
      <h3 id={heading}>{t("hill.title")}</h3>
      <p className="section-hint">{t("hill.hint")}</p>
      <svg
        className="plan-hill-chart"
        viewBox={`0 0 ${WIDTH} 132`}
        role="img"
        aria-label={t("hill.chartLabel", {
          placed: targets.filter((target) => target.position !== null).length,
          total: targets.length,
        })}
      >
        <path className="plan-hill-curve" d={CURVE} />
        <line
          className="plan-hill-middle"
          x1={x(50)}
          x2={x(50)}
          y1={y(50) - 6}
          y2={BASE + 4}
        />
        <text className="plan-hill-side" x={x(25)} y={126} textAnchor="middle">
          {t("hill.figuring")}
        </text>
        <text className="plan-hill-side" x={x(75)} y={126} textAnchor="middle">
          {t("hill.doing")}
        </text>
        {targets.map((target, index) =>
          target.position === null ? null : (
            <g
              key={`${target.kind}:${target.id}`}
              className={`plan-hill-dot${target.stale ? " is-stale" : ""}`}
              data-testid="hill-dot"
              data-id={target.id}
              data-position={target.position}
            >
              <circle cx={x(target.position)} cy={y(target.position)} r={9} />
              <text
                x={x(target.position)}
                y={y(target.position) + 3.5}
                textAnchor="middle"
              >
                {index + 1}
              </text>
            </g>
          ),
        )}
      </svg>
      <ol className="plan-hill-list">
        {targets.map((target, index) => (
          <HillRow
            key={`${target.kind}:${target.id}:${target.pointCount}`}
            projectId={projectId}
            target={target}
            index={index + 1}
          />
        ))}
      </ol>
    </section>
  );
}

function HillRow({
  projectId,
  target,
  index,
}: {
  projectId: string;
  target: HillTarget;
  index: number;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const slider = useId();
  const [value, setValue] = useState(target.position ?? 0);
  const move = useMutation({
    mutationFn: async (position: number) =>
      hillTargetSchema.parse(
        await request("/api/hill-points", {
          method: "POST",
          body: JSON.stringify(
            target.kind === "phase"
              ? { phaseId: target.id, position }
              : { taskId: target.id, position },
          ),
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: hillKey(projectId) }),
  });
  const when = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
  });
  const side = (position: number) =>
    position < 50
      ? t("hill.figuring")
      : position > 50
        ? t("hill.doing")
        : t("hill.top");
  return (
    <li
      className="plan-hill-row"
      data-testid="hill-target"
      data-kind={target.kind}
      data-stale={target.stale}
    >
      <div className="plan-hill-head">
        <span className="plan-hill-index" aria-hidden="true">
          {index}
        </span>
        <strong className="plan-hill-name">{target.name}</strong>
        {target.stale && (
          <span className="plan-hill-flag" data-testid="hill-stale">
            {t("hill.stale")}
          </span>
        )}
        <span className="plan-hill-where" data-testid="hill-position">
          {target.position === null
            ? t("hill.unplaced")
            : `${side(target.position)} · ${target.position}`}
        </span>
      </div>
      {target.canMove && (
        <form
          className="plan-hill-move"
          onSubmit={(event) => {
            event.preventDefault();
            move.mutate(value);
          }}
        >
          <label className="sr-only" htmlFor={slider}>
            {t("hill.positionFor", { name: target.name })}
          </label>
          <input
            id={slider}
            type="range"
            min={0}
            max={100}
            step={5}
            value={value}
            data-testid="hill-slider"
            aria-valuetext={`${side(value)} · ${value}`}
            onChange={(event) => setValue(Number(event.target.value))}
          />
          <output className="plan-hill-value" htmlFor={slider}>
            {value}
          </output>
          <Button
            type="submit"
            className="button-quiet"
            data-testid="hill-record"
            disabled={move.isPending}
          >
            {t("hill.record")}
          </Button>
        </form>
      )}
      {move.isError && (
        <p className="alert" role="alert">
          {t(errorKey(move.error))}
        </p>
      )}
      {target.history.length > 0 && (
        <p className="plan-hill-history" data-testid="hill-history">
          {t("hill.history")}{" "}
          {target.history
            .slice(0, 5)
            .map(
              (point) =>
                `${point.position} (${when.format(new Date(point.createdAt))})`,
            )
            .join(" ← ")}
        </p>
      )}
    </li>
  );
}
