export type BindingRow = {
  id: number; user_id: number; taiko_id: string; source: "wahlap" | "hiroba" | "manual";
  manual_account_id: string | null; display_name?: string | null; is_current: number;
  verified_title: string | null; verified_titleplate_id: number | null; mydon_showcase_layout: string;
  created_at: string; updated_at: string;
};
