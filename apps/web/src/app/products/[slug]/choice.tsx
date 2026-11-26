"use client";

import type { ProductVariant } from "@shop/shared";
import { createContext, useContext, useState, type ReactNode } from "react";
import { initialChoice } from "./variant-options";

type Choice = { chosen: Record<string, string>; setChosen: (chosen: Record<string, string>) => void };

const ChoiceContext = createContext<Choice | null>(null);

// The size and colour the shopper has picked, shared by the option buttons and the photos (picking
// a colour shows its photos)
export function ChoiceProvider({ variants, children }: { variants: ProductVariant[]; children: ReactNode }) {
  const [chosen, setChosen] = useState(() => initialChoice(variants));
  return <ChoiceContext value={{ chosen, setChosen }}>{children}</ChoiceContext>;
}

export function useChoice(): Choice {
  const choice = useContext(ChoiceContext);
  if (!choice) throw new Error("useChoice needs a ChoiceProvider");
  return choice;
}
