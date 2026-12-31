"use client";

import * as React from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";

import { MOTION } from "./presets";

const groupVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: MOTION.stagger } },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: MOTION.rise },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION.slow, ease: MOTION.ease },
  },
};

/** Container that staggers its `RevealItem` children in on mount. */
export function RevealGroup({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} variants={groupVariants} initial="hidden" animate="show">
      {children}
    </motion.div>
  );
}

/** Fades and lifts in. Inside a `RevealGroup` it staggers; alone it animates on mount. */
export function RevealItem({
  className,
  children,
  standalone = false,
  delay = 0,
}: {
  className?: string;
  children: React.ReactNode;
  /** Set when used outside a RevealGroup. */
  standalone?: boolean;
  delay?: number;
}) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  if (standalone) {
    return (
      <motion.div
        className={className}
        initial="hidden"
        animate="show"
        variants={{
          hidden: itemVariants.hidden,
          show: {
            opacity: 1,
            y: 0,
            transition: { duration: MOTION.slow, ease: MOTION.ease, delay },
          },
        }}
      >
        {children}
      </motion.div>
    );
  }
  return (
    <motion.div className={className} variants={itemVariants}>
      {children}
    </motion.div>
  );
}
