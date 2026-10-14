import type { IconDefinition } from "@fortawesome/free-solid-svg-icons";
import type { SVGProps } from "react";
import { cx } from "../../lib/cx";

type FontAwesomeIconProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  icon: IconDefinition;
  spin?: boolean;
};

export function FontAwesomeIcon({ className = "", icon, spin = false, ...props }: FontAwesomeIconProps) {
  const [width, height, , , pathData] = icon.icon;
  const classes = cx("plotIcon", spin ? "plotIconSpin" : "", className);
  const paths = Array.isArray(pathData) ? pathData : [pathData];

  return (
    <svg
      {...props}
      aria-hidden={props["aria-label"] ? undefined : props["aria-hidden"] ?? true}
      className={classes}
      data-icon={icon.iconName}
      data-prefix={icon.prefix}
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      {paths.map((path, index) => <path d={path} fill="currentColor" key={index} />)}
    </svg>
  );
}
