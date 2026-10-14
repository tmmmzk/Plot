import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";

type SettingsSectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  description?: ReactNode;
  headingActions?: ReactNode;
  title?: ReactNode;
};

export function SettingsSection({ children, className = "", description, headingActions, title, ...props }: SettingsSectionProps) {
  const classes = cx("settingsSection", className);
  const headingClasses = cx("settingsSectionHeading", description ? "hasDescription" : "");
  return (
    <section className={classes} {...props}>
      {title && (
        <div className={headingClasses}>
          {description ? (
            <div className="settingsSectionHeadingCopy">
              <h2>{title}</h2>
              <p className="settingsDescription">{description}</p>
            </div>
          ) : <h2>{title}</h2>}
          {headingActions}
        </div>
      )}
      {children}
    </section>
  );
}
