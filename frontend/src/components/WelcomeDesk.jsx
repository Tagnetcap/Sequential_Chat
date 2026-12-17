import { motion, useReducedMotion } from "motion/react";
import { IconArrowRight } from "./Icons";
import ClickSpark from "./reactbits/ClickSpark";
import SpotlightCard from "./reactbits/SpotlightCard";
import TechText from "./reactbits/TechText";
import RunComposer from "./RunComposer";

const PRESETS = [
  {
    tickers: ["NVDA", "TSLA"],
    timeframe: 30,
    instructions: "Include a data table comparing 30-day performance and news drivers.",
    title: "NVDA vs TSLA · 30D",
    subtitle: "30-day price performance table and key news catalysts.",
  },
  {
    tickers: ["AAPL", "MSFT"],
    timeframe: 30,
    instructions: "Highlight key product and earnings news.",
    title: "AAPL vs MSFT · 30D",
    subtitle: "Product launches and quarterly earnings drivers.",
  },
  {
    tickers: ["GOOGL", "AMZN"],
    timeframe: 90,
    instructions: "Summarize 90-day momentum and regulatory headlines.",
    title: "GOOGL vs AMZN · 90D",
    subtitle: "90-day momentum alongside regulatory developments.",
  },
];

export default function WelcomeDesk({
  effectiveTheme,
  composerProps,
  onSelectPreset,
}) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <section id="welcome-card" className="new-run-view" aria-label="Start a comparison">
      <div className="new-run-hero">
        <h1 className="sr-only">Multi-Agent Sequential Workflow Studio</h1>
        <TechText
          text="Workflow Studio"
          fontWeight={600}
          fontSize={84}
          reveal="letter"
          dashLength={4}
          dashGap={2}
          specks={14}
          clickKick
          guides={false}
          fontFamily=""
          letterSpacing={-0.04}
          accentColor="currentColor"
          reach={180}
          softness={0.75}
          lineStyle="dashed"
          strokeWidth={1.5}
          speed={0.55}
          bounce={0.22}
          selection
          labels
          color="currentColor"
          align="center"
          draggable
          sweep
          themeKey={effectiveTheme}
        />
        <p className="new-run-subtitle">
          Sequential three-stage stock analysis — live Python metrics, news synthesis, and
          verified Markdown reports.
        </p>
      </div>

      <div className="new-run-composer-wrap">
        <RunComposer {...composerProps} />
      </div>

      <div className="presets-section">
        <div className="presets-section-header">
          <h2 className="presets-section-title">Research Templates</h2>
          <span className="helper-text">Select a template to populate the workspace above</span>
        </div>
        <div className="preset-list">
          {PRESETS.map((preset, idx) => {
            const card = (
              <ClickSpark fullWidth>
                <SpotlightCard
                  as="button"
                  type="button"
                  className="preset-btn"
                  onClick={() => onSelectPreset(preset)}
                >
                  <div className="preset-btn-top">
                    <div className="preset-btn-badges">
                      {preset.tickers.map((symbol) => (
                        <span key={symbol} className="preset-ticker-pill">
                          {symbol}
                        </span>
                      ))}
                      <span className="preset-timeframe-pill">{preset.timeframe}D</span>
                    </div>
                    <IconArrowRight className="preset-arrow" />
                  </div>
                  <span className="preset-btn-title">{preset.title}</span>
                  <span className="preset-btn-sub">{preset.subtitle}</span>
                </SpotlightCard>
              </ClickSpark>
            );

            if (prefersReducedMotion) {
              return <div key={preset.title}>{card}</div>;
            }

            return (
              <motion.div
                key={preset.title}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: idx * 0.05, ease: [0.22, 1, 0.36, 1] }}
              >
                {card}
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
