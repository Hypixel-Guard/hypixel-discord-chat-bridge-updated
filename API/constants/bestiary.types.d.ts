export type BestiaryConstant = {
  brackets: Record<string, number[]>;
  bracketSets: Record<string, Record<string, number[]>>;
  islands: Record<string, Island>;
};

type Island = {
  name: string;
  mobs: Mob[];
};

type Mob = {
  name: string;
  cap: number;
  mobs: string[];
  bracket: number;
  bracketType?: string;
};

type RawMob = {
  name: string;
  item?: string;
  skullOwner?: string;
  texture?: string;
  cap: number;
  mobs: string[];
  bracket: number;
  bracketType?: string;
};
