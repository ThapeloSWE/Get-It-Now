export type CountdownDatabase = {
  public: {
    Tables: {
      system_config: {
        Row: { id: boolean; platform_mode: "PRODUCTION_LIVE" };
        Insert: { id?: boolean; platform_mode?: "PRODUCTION_LIVE" };
        Update: { id?: boolean; platform_mode?: "PRODUCTION_LIVE" };
        Relationships: [];
      };
      early_access_leads: {
        Row: {
          id: string; full_name: string; email: string; whatsapp_number: string;
          role: "Buyer" | "Vendor" | "Driver"; district: string;
          consented_at: string; created_at: string;
        };
        Insert: {
          id?: string; full_name: string; email: string; whatsapp_number: string;
          role: "Buyer" | "Vendor" | "Driver"; district: string;
          consented_at?: string; created_at?: string;
        };
        Update: {
          full_name?: string; email?: string; whatsapp_number?: string;
          role?: "Buyer" | "Vendor" | "Driver"; district?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      save_countdown_lead: {
        Args: {
          p_request_id: string; p_full_name: string; p_email: string;
          p_phone: string; p_role: string; p_district: string;
        };
        Returns: "created" | "replayed" | "conflict";
      };
      admin_early_access_lead_counts: {
        Args: Record<string, never>;
        Returns: Array<{ kind: "role" | "district"; label: string; count: number }>;
      };
      admin_commercial_metrics: {
        Args: Record<string, never>;
        Returns: Array<{ kind: "active_vendors" | "paid_orders" | "gmv_minor"; count: number }>;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
