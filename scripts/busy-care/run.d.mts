export type CareAction = "test" | "switch" | "sync";
export type CareResult = {
  status: string;
  switched: boolean;
  error?: string | null;
  rows_changed?: number;
  prices_shown?: boolean;
  stock_shown?: boolean;
  items?: { in_busy: number; on_site_before: number; on_site_after: number; without_price: number } | null;
  matching?: { same_name_kept: number; new_on_site: number; leaving_site: number } | null;
  renamed?: { from: string; to: string }[];
  new_items?: string[];
  gone_items?: string[];
  photos_not_in_001?: string[];
  diagnosis?: string[];
  fields_not_used?: Record<string, string[]>;
  busy_data_status?: unknown;
  sample?: { name: string; price: number | null; stock: number }[];
  api_calls?: number;
  api_calls_left_today?: string | null;
};
export function runCare(options: {
  action: CareAction;
  env?: Record<string, string | undefined>;
  dataDir?: string;
  exclusions?: unknown;
  minGapMs?: number;
}): Promise<CareResult>;
