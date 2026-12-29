/** An L that becomes the Arabic lam when flipped. Keep in step with public/favicon.svg. */
const MARK = "M0 0H24V62A14 14 0 0 0 38 76H60V58H84V100H38A38 38 0 0 1 0 62Z";

type LogoProps = { className?: string };

/** The mark alone. It flips with the page direction. */
export function LifeOSMark({ className = "h-8" }: LogoProps) {
  return (
    <svg viewBox="0 0 84 100" fill="currentColor" className={`mark-flip ${className}`} aria-hidden="true">
      <path d={MARK} />
    </svg>
  );
}

/** The full name, whose first letter is the mark. Use the mark beside plain text in right-to-left. */
export function LifeOSWordmark({ className = "h-7" }: LogoProps) {
  return (
    <svg viewBox="0 0 448 100" fill="currentColor" className={className} aria-hidden="true">
      <path className="mark-turn" d="M0 0H24V62A14 14 0 0 0 38 76H60V58H84V100H38A38 38 0 0 1 0 62Z" />
      <path d="M94 0H118V20H94ZM94 30H118V100H94Z" />
      <path d="M128 100V38A38 38 0 0 1 166 0H184V24H166A14 14 0 0 0 152 38V40H180V61H152V100Z" />
      <path fillRule="evenodd" transform="translate(190 0)" d="M72 65V74H24A10 10 0 0 0 34 83H68V100H36A36 36 0 0 1 0 64A34 34 0 0 1 34 30H38A34 34 0 0 1 72 64ZM24 60H48A12 12 0 0 0 24 60Z" />
      <path fillRule="evenodd" transform="translate(272 0)" d="M38 0H50A38 38 0 0 1 88 38V62A38 38 0 0 1 50 100H38A38 38 0 0 1 0 62V38A38 38 0 0 1 38 0ZM38 22A14 14 0 0 0 24 36V64A14 14 0 0 0 38 78H50A14 14 0 0 0 64 64V36A14 14 0 0 0 50 22Z" />
      <path transform="translate(370 0)" fill="none" stroke="currentColor" strokeWidth="22" d="M74 11H30.5A19.5 19.5 0 0 0 30.5 50H47A19.5 19.5 0 0 1 47 89H3" />
    </svg>
  );
}

/** The mark as one stroke, so it can draw itself. Its outline is the same as MARK. */
const MARK_LINE = "M12 0V62A26 26 0 0 0 38 88H72V58";

/** The mark drawing itself on repeat while the assistant thinks. The text beside it says so. */
export function ThinkingMark({ className = "h-5" }: LogoProps) {
  return (
    <svg viewBox="0 0 84 100" className={`mark-flip ${className}`} aria-hidden="true">
      <path className="thinking-line" fill="none" stroke="currentColor" strokeWidth="24" d={MARK_LINE} />
    </svg>
  );
}

/** The mark filling from the top of the stem to the tip of the foot. `progress` runs from 0 to 1. */
export function ProgressMark({ progress, className = "h-10" }: LogoProps & { progress: number }) {
  return (
    <svg viewBox="0 0 84 100" className={`mark-flip ${className}`} aria-hidden="true">
      <path className="fill-line" d={MARK} />
      <path
        className="progress-line"
        fill="none"
        stroke="currentColor"
        strokeWidth="24"
        strokeDashoffset={168 * (1 - progress)}
        d={MARK_LINE}
      />
    </svg>
  );
}

/** The logo for either page direction. */
export function LifeOSLogo({ name }: { name: string }) {
  return (
    <>
      <LifeOSWordmark className="h-7 rtl:hidden" />
      <span className="sr-only rtl:hidden">{name}</span>
      <span className="hidden items-center gap-2 rtl:flex">
        <LifeOSMark className="h-7" />
        <bdi className="font-display text-2xl leading-7 font-bold">{name}</bdi>
      </span>
    </>
  );
}
