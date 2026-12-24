export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      air_cross_trade_plans: {
        Row: {
          case_id: string
          context_hash: string
          created_at: string
          created_by: string
          id: string
          parent_id: string | null
          plan: NonNullable<Json>
          request: NonNullable<Json>
          request_context_hash: string
          revision: number
          source_snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          case_id: string
          context_hash: string
          created_at?: string
          created_by: string
          id: string
          parent_id?: string | null
          plan: NonNullable<Json>
          request: NonNullable<Json>
          request_context_hash: string
          revision: number
          source_snapshot: NonNullable<Json>
        }
        Update: {
          case_id?: string
          context_hash?: string
          created_at?: string
          created_by?: string
          id?: string
          parent_id?: string | null
          plan?: NonNullable<Json>
          request?: NonNullable<Json>
          request_context_hash?: string
          revision?: number
          source_snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "air_cross_trade_plans_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "air_cross_trade_plans_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "air_cross_trade_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      air_cross_trade_pricing_receipts: {
        Row: {
          case_id: string
          context_hash: string
          created_at: string
          created_by: string
          id: string
          plan_id: string
          pricing_run_id: string
          source_snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          case_id: string
          context_hash: string
          created_at?: string
          created_by: string
          id: string
          plan_id: string
          pricing_run_id: string
          source_snapshot: NonNullable<Json>
        }
        Update: {
          case_id?: string
          context_hash?: string
          created_at?: string
          created_by?: string
          id?: string
          plan_id?: string
          pricing_run_id?: string
          source_snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "air_cross_trade_pricing_receipts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "air_cross_trade_pricing_receipts_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "air_cross_trade_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "air_cross_trade_pricing_receipts_pricing_run_id_fkey"
            columns: ["pricing_run_id"]
            isOneToOne: true
            referencedRelation: "pricing_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      air_handling_profiles: {
        Row: {
          airport: string
          cargo_class: string
          created_at: string
          created_by: string | null
          direction: string
          effective_from: string
          effective_to: string | null
          evidence: NonNullable<Json>
          id: string
          parent_id: string | null
          rates: NonNullable<Json>
          revision: number
          source_reference: string
          supplier: string
        }
        ComputedFields: never
        Insert: {
          airport: string
          cargo_class: string
          created_at?: string
          created_by?: string | null
          direction: string
          effective_from: string
          effective_to?: string | null
          evidence: NonNullable<Json>
          id: string
          parent_id?: string | null
          rates: NonNullable<Json>
          revision: number
          source_reference: string
          supplier: string
        }
        Update: {
          airport?: string
          cargo_class?: string
          created_at?: string
          created_by?: string | null
          direction?: string
          effective_from?: string
          effective_to?: string | null
          evidence?: NonNullable<Json>
          id?: string
          parent_id?: string | null
          rates?: NonNullable<Json>
          revision?: number
          source_reference?: string
          supplier?: string
        }
        Relationships: [
          {
            foreignKeyName: "air_handling_profiles_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "air_handling_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      air_handling_selections: {
        Row: {
          case_id: string
          context_hash: string
          created_at: string
          created_by: string
          id: string
          profile_id: string | null
          source_reference: string
          version: number
          warehouse_bracket_confirmed: boolean
        }
        ComputedFields: never
        Insert: {
          case_id: string
          context_hash: string
          created_at?: string
          created_by: string
          id: string
          profile_id?: string | null
          source_reference: string
          version: number
          warehouse_bracket_confirmed?: boolean
        }
        Update: {
          case_id?: string
          context_hash?: string
          created_at?: string
          created_by?: string
          id?: string
          profile_id?: string | null
          source_reference?: string
          version?: number
          warehouse_bracket_confirmed?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "air_handling_selections_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "air_handling_selections_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "air_handling_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      air_tariff_bases: {
        Row: {
          basis: NonNullable<Json>
          catalogue_id: string
          selection_id: string
        }
        ComputedFields: never
        Insert: {
          basis: NonNullable<Json>
          catalogue_id: string
          selection_id: string
        }
        Update: {
          basis?: NonNullable<Json>
          catalogue_id?: string
          selection_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "air_tariff_bases_catalogue_id_fkey"
            columns: ["catalogue_id"]
            isOneToOne: false
            referencedRelation: "air_tariff_catalogues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "air_tariff_bases_selection_id_fkey"
            columns: ["selection_id"]
            isOneToOne: true
            referencedRelation: "air_handling_selections"
            referencedColumns: ["id"]
          },
        ]
      }
      air_tariff_catalogues: {
        Row: {
          created_at: string
          created_by: string | null
          effective_from: string
          effective_to: string | null
          id: string
          parent_id: string | null
          payload: NonNullable<Json>
          revision: number
          source_reference: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_from: string
          effective_to?: string | null
          id: string
          parent_id?: string | null
          payload: NonNullable<Json>
          revision: number
          source_reference: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          parent_id?: string | null
          payload?: NonNullable<Json>
          revision?: number
          source_reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "air_tariff_catalogues_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: true
            referencedRelation: "air_tariff_catalogues"
            referencedColumns: ["id"]
          },
        ]
      }
      app_roles: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          role: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
      border_clearing_rates: {
        Row: {
          amount_20ft: number | null
          amount_40ft: number | null
          calculation_method: string | null
          charge_code: string
          charge_name: string
          corridor: string
          country: string
          created_at: string | null
          currency: string | null
          effective_date: string | null
          id: string
          is_active: boolean | null
          notes: string | null
          source_document: string | null
        }
        ComputedFields: never
        Insert: {
          amount_20ft?: number | null
          amount_40ft?: number | null
          calculation_method?: string | null
          charge_code: string
          charge_name: string
          corridor: string
          country: string
          created_at?: string | null
          currency?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          source_document?: string | null
        }
        Update: {
          amount_20ft?: number | null
          amount_40ft?: number | null
          calculation_method?: string | null
          charge_code?: string
          charge_name?: string
          corridor?: string
          country?: string
          created_at?: string | null
          currency?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          source_document?: string | null
        }
        Relationships: []
      }
      cargo_equipment: {
        Row: {
          cargo_line_id: string | null
          case_id: string
          created_at: string | null
          equipment_type: string
          id: string
          quantity: number
          source_email_id: string | null
          source_excerpt: string | null
          source_quote_request_line_id: string | null
          status: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_line_id?: string | null
          case_id: string
          created_at?: string | null
          equipment_type: string
          id?: string
          quantity: number
          source_email_id?: string | null
          source_excerpt?: string | null
          source_quote_request_line_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          cargo_line_id?: string | null
          case_id?: string
          created_at?: string | null
          equipment_type?: string
          id?: string
          quantity?: number
          source_email_id?: string | null
          source_excerpt?: string | null
          source_quote_request_line_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cargo_equipment_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cargo_equipment_line_case_fk"
            columns: ["cargo_line_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cargo_lines"
            referencedColumns: ["id", "case_id"]
          },
          {
            foreignKeyName: "cargo_equipment_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cargo_equipment_source_quote_request_line_id_fkey"
            columns: ["source_quote_request_line_id"]
            isOneToOne: false
            referencedRelation: "quote_request_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      cargo_lines: {
        Row: {
          case_id: string
          created_at: string | null
          description: string | null
          hs_code: string | null
          id: string
          is_current: boolean
          line_index: number
          pieces_count: number | null
          source_email_id: string | null
          source_excerpt: string | null
          source_quote_request_line_id: string | null
          status: string
          supersedes_cargo_line_id: string | null
          updated_at: string | null
          value_currency: string | null
          value_number: number | null
          volume_cbm: number | null
          weight_kg: number | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string | null
          description?: string | null
          hs_code?: string | null
          id?: string
          is_current?: boolean
          line_index: number
          pieces_count?: number | null
          source_email_id?: string | null
          source_excerpt?: string | null
          source_quote_request_line_id?: string | null
          status?: string
          supersedes_cargo_line_id?: string | null
          updated_at?: string | null
          value_currency?: string | null
          value_number?: number | null
          volume_cbm?: number | null
          weight_kg?: number | null
        }
        Update: {
          case_id?: string
          created_at?: string | null
          description?: string | null
          hs_code?: string | null
          id?: string
          is_current?: boolean
          line_index?: number
          pieces_count?: number | null
          source_email_id?: string | null
          source_excerpt?: string | null
          source_quote_request_line_id?: string | null
          status?: string
          supersedes_cargo_line_id?: string | null
          updated_at?: string | null
          value_currency?: string | null
          value_number?: number | null
          volume_cbm?: number | null
          weight_kg?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "cargo_lines_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cargo_lines_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cargo_lines_source_quote_request_line_id_fkey"
            columns: ["source_quote_request_line_id"]
            isOneToOne: false
            referencedRelation: "quote_request_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cargo_lines_supersedes_cargo_line_id_fkey"
            columns: ["supersedes_cargo_line_id"]
            isOneToOne: false
            referencedRelation: "cargo_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      carrier_billing_templates: {
        Row: {
          base_reference: string | null
          calculation_method: string
          carrier: string
          charge_code: string
          charge_name: string
          created_at: string | null
          currency: string | null
          default_amount: number | null
          effective_date: string | null
          evidence_level: string | null
          id: string
          invoice_sequence: number | null
          invoice_type: string | null
          is_active: boolean | null
          is_variable: boolean | null
          notes: string | null
          operation_type: string | null
          source_documents: string[] | null
          updated_at: string | null
          variable_unit: string | null
          vat_rate: number | null
        }
        ComputedFields: never
        Insert: {
          base_reference?: string | null
          calculation_method: string
          carrier: string
          charge_code: string
          charge_name: string
          created_at?: string | null
          currency?: string | null
          default_amount?: number | null
          effective_date?: string | null
          evidence_level?: string | null
          id?: string
          invoice_sequence?: number | null
          invoice_type?: string | null
          is_active?: boolean | null
          is_variable?: boolean | null
          notes?: string | null
          operation_type?: string | null
          source_documents?: string[] | null
          updated_at?: string | null
          variable_unit?: string | null
          vat_rate?: number | null
        }
        Update: {
          base_reference?: string | null
          calculation_method?: string
          carrier?: string
          charge_code?: string
          charge_name?: string
          created_at?: string | null
          currency?: string | null
          default_amount?: number | null
          effective_date?: string | null
          evidence_level?: string | null
          id?: string
          invoice_sequence?: number | null
          invoice_type?: string | null
          is_active?: boolean | null
          is_variable?: boolean | null
          notes?: string | null
          operation_type?: string | null
          source_documents?: string[] | null
          updated_at?: string | null
          variable_unit?: string | null
          vat_rate?: number | null
        }
        Relationships: []
      }
      case_document_analysis_results: {
        Row: {
          analysis_id: string
          created_at: string
          outcome: string
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          analysis_id: string
          created_at?: string
          outcome: string
          result: NonNullable<Json>
        }
        Update: {
          analysis_id?: string
          created_at?: string
          outcome?: string
          result?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "case_document_analysis_results_analysis_id_fkey"
            columns: ["analysis_id"]
            isOneToOne: true
            referencedRelation: "case_document_analysis_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      case_document_analysis_runs: {
        Row: {
          actor_user_id: string
          case_id: string
          context: NonNullable<Json>
          context_hash: string
          created_at: string
          id: string
          job_id: string | null
          mode: string
          sequence: number
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          case_id: string
          context: NonNullable<Json>
          context_hash: string
          created_at?: string
          id: string
          job_id?: string | null
          mode: string
          sequence?: never
        }
        Update: {
          actor_user_id?: string
          case_id?: string
          context?: NonNullable<Json>
          context_hash?: string
          created_at?: string
          id?: string
          job_id?: string | null
          mode?: string
          sequence?: never
        }
        Relationships: [
          {
            foreignKeyName: "case_document_analysis_runs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_document_analysis_runs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "case_puzzle_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      case_document_metadata: {
        Row: {
          amount_ht: number | null
          amount_ttc: number | null
          awb_number: string | null
          bl_number: string | null
          carrier: string | null
          case_document_id: string
          client: string | null
          consignee: string | null
          container_numbers: string[] | null
          created_at: string | null
          currency: string | null
          document_date: string | null
          document_financial_profile: string | null
          document_reference: string | null
          document_type_refined: string | null
          emitter: string | null
          evidence_basis: string[] | null
          evidence_level: string | null
          goods_description: string | null
          hbl_number: string | null
          id: string
          invoice_number: string | null
          matching_confidence: number | null
          notes_operator: string | null
          packages: number | null
          port_discharge: string | null
          port_loading: string | null
          updated_at: string | null
          vat: number | null
          vessel: string | null
          volume_cbm: number | null
          voyage: string | null
          weight_kg: number | null
        }
        ComputedFields: never
        Insert: {
          amount_ht?: number | null
          amount_ttc?: number | null
          awb_number?: string | null
          bl_number?: string | null
          carrier?: string | null
          case_document_id: string
          client?: string | null
          consignee?: string | null
          container_numbers?: string[] | null
          created_at?: string | null
          currency?: string | null
          document_date?: string | null
          document_financial_profile?: string | null
          document_reference?: string | null
          document_type_refined?: string | null
          emitter?: string | null
          evidence_basis?: string[] | null
          evidence_level?: string | null
          goods_description?: string | null
          hbl_number?: string | null
          id?: string
          invoice_number?: string | null
          matching_confidence?: number | null
          notes_operator?: string | null
          packages?: number | null
          port_discharge?: string | null
          port_loading?: string | null
          updated_at?: string | null
          vat?: number | null
          vessel?: string | null
          volume_cbm?: number | null
          voyage?: string | null
          weight_kg?: number | null
        }
        Update: {
          amount_ht?: number | null
          amount_ttc?: number | null
          awb_number?: string | null
          bl_number?: string | null
          carrier?: string | null
          case_document_id?: string
          client?: string | null
          consignee?: string | null
          container_numbers?: string[] | null
          created_at?: string | null
          currency?: string | null
          document_date?: string | null
          document_financial_profile?: string | null
          document_reference?: string | null
          document_type_refined?: string | null
          emitter?: string | null
          evidence_basis?: string[] | null
          evidence_level?: string | null
          goods_description?: string | null
          hbl_number?: string | null
          id?: string
          invoice_number?: string | null
          matching_confidence?: number | null
          notes_operator?: string | null
          packages?: number | null
          port_discharge?: string | null
          port_loading?: string | null
          updated_at?: string | null
          vat?: number | null
          vessel?: string | null
          volume_cbm?: number | null
          voyage?: string | null
          weight_kg?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "case_document_metadata_case_document_id_fkey"
            columns: ["case_document_id"]
            isOneToOne: true
            referencedRelation: "case_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      case_documents: {
        Row: {
          case_id: string
          created_at: string | null
          document_type: string
          extracted_text: string | null
          file_name: string
          file_size: number | null
          id: string
          mime_type: string | null
          storage_path: string
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string | null
          document_type: string
          extracted_text?: string | null
          file_name: string
          file_size?: number | null
          id?: string
          mime_type?: string | null
          storage_path: string
          uploaded_by: string
        }
        Update: {
          case_id?: string
          created_at?: string | null
          document_type?: string
          extracted_text?: string | null
          file_name?: string
          file_size?: number | null
          id?: string
          mime_type?: string | null
          storage_path?: string
          uploaded_by?: string
        }
        Relationships: []
      }
      case_puzzle_jobs: {
        Row: {
          attempt: number
          case_id: string
          completed_at: string | null
          created_at: string
          created_by: string
          duration_ms: number | null
          error_message: string | null
          final_result: Json | null
          id: string
          last_heartbeat: string
          progress: number
          request_params: Json | null
          started_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          case_id: string
          completed_at?: string | null
          created_at?: string
          created_by: string
          duration_ms?: number | null
          error_message?: string | null
          final_result?: Json | null
          id?: string
          last_heartbeat?: string
          progress?: number
          request_params?: Json | null
          started_at?: string | null
          status?: string
        }
        Update: {
          attempt?: number
          case_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string
          duration_ms?: number | null
          error_message?: string | null
          final_result?: Json | null
          id?: string
          last_heartbeat?: string
          progress?: number
          request_params?: Json | null
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "case_puzzle_jobs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      case_timeline_events: {
        Row: {
          actor_type: string | null
          actor_user_id: string | null
          case_id: string
          created_at: string | null
          event_data: Json | null
          event_type: string
          id: string
          new_value: string | null
          previous_value: string | null
          related_email_id: string | null
          related_fact_id: string | null
          related_gap_id: string | null
          related_pricing_run_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_type?: string | null
          actor_user_id?: string | null
          case_id: string
          created_at?: string | null
          event_data?: Json | null
          event_type: string
          id?: string
          new_value?: string | null
          previous_value?: string | null
          related_email_id?: string | null
          related_fact_id?: string | null
          related_gap_id?: string | null
          related_pricing_run_id?: string | null
        }
        Update: {
          actor_type?: string | null
          actor_user_id?: string | null
          case_id?: string
          created_at?: string | null
          event_data?: Json | null
          event_type?: string
          id?: string
          new_value?: string | null
          previous_value?: string | null
          related_email_id?: string | null
          related_fact_id?: string | null
          related_gap_id?: string | null
          related_pricing_run_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "case_timeline_events_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_timeline_events_related_email_id_fkey"
            columns: ["related_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_timeline_events_related_fact_id_fkey"
            columns: ["related_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_timeline_events_related_gap_id_fkey"
            columns: ["related_gap_id"]
            isOneToOne: false
            referencedRelation: "quote_gaps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_timeline_events_related_pricing_run_id_fkey"
            columns: ["related_pricing_run_id"]
            isOneToOne: false
            referencedRelation: "pricing_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      client_gap_requests: {
        Row: {
          case_id: string
          created_at: string
          created_by: string | null
          draft_body: string | null
          draft_subject: string | null
          gap_key: string
          id: string
          matched_fact_key: string | null
          response_email_id: string | null
          sent_at: string | null
          source_email_id: string | null
          source_timeline_event_id: string | null
          status: string
          updated_at: string
          validated_fact_id: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by?: string | null
          draft_body?: string | null
          draft_subject?: string | null
          gap_key: string
          id?: string
          matched_fact_key?: string | null
          response_email_id?: string | null
          sent_at?: string | null
          source_email_id?: string | null
          source_timeline_event_id?: string | null
          status?: string
          updated_at?: string
          validated_fact_id?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string | null
          draft_body?: string | null
          draft_subject?: string | null
          gap_key?: string
          id?: string
          matched_fact_key?: string | null
          response_email_id?: string | null
          sent_at?: string | null
          source_email_id?: string | null
          source_timeline_event_id?: string | null
          status?: string
          updated_at?: string
          validated_fact_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_gap_requests_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_gap_requests_response_email_id_fkey"
            columns: ["response_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_gap_requests_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_gap_requests_source_timeline_event_id_fkey"
            columns: ["source_timeline_event_id"]
            isOneToOne: false
            referencedRelation: "case_timeline_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_gap_requests_validated_fact_id_fkey"
            columns: ["validated_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          code: string
          country_code: string | null
          created_at: string
          created_by: string | null
          email_domains: string[]
          is_active: boolean
          legal_name: string
          ninea: string | null
          notes: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          country_code?: string | null
          created_at?: string
          created_by?: string | null
          email_domains?: string[]
          is_active?: boolean
          legal_name: string
          ninea?: string | null
          notes?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          country_code?: string | null
          created_at?: string
          created_by?: string | null
          email_domains?: string[]
          is_active?: boolean
          legal_name?: string
          ninea?: string | null
          notes?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      commodity_categories: {
        Row: {
          cargo_type: string | null
          confidence: number | null
          created_at: string | null
          designation_normalized: string | null
          designation_raw: string
          evidence_level: string | null
          hs_chapter: number | null
          id: string
          is_validated: boolean | null
          notes_operator: string | null
          pad_category: string | null
          pad_category_label: string | null
          source_documents: string[] | null
          terminal_category: string | null
          terminal_handling_code: string | null
          terminal_provider: string | null
          terminal_storage_code_p1: string | null
          terminal_storage_code_p2: string | null
          terminal_storage_code_p3: string | null
          unit_basis: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_type?: string | null
          confidence?: number | null
          created_at?: string | null
          designation_normalized?: string | null
          designation_raw: string
          evidence_level?: string | null
          hs_chapter?: number | null
          id?: string
          is_validated?: boolean | null
          notes_operator?: string | null
          pad_category?: string | null
          pad_category_label?: string | null
          source_documents?: string[] | null
          terminal_category?: string | null
          terminal_handling_code?: string | null
          terminal_provider?: string | null
          terminal_storage_code_p1?: string | null
          terminal_storage_code_p2?: string | null
          terminal_storage_code_p3?: string | null
          unit_basis?: string | null
          updated_at?: string | null
        }
        Update: {
          cargo_type?: string | null
          confidence?: number | null
          created_at?: string | null
          designation_normalized?: string | null
          designation_raw?: string
          evidence_level?: string | null
          hs_chapter?: number | null
          id?: string
          is_validated?: boolean | null
          notes_operator?: string | null
          pad_category?: string | null
          pad_category_label?: string | null
          source_documents?: string[] | null
          terminal_category?: string | null
          terminal_handling_code?: string | null
          terminal_provider?: string | null
          terminal_storage_code_p1?: string | null
          terminal_storage_code_p2?: string | null
          terminal_storage_code_p3?: string | null
          unit_basis?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      commodity_classification_candidates: {
        Row: {
          article_id: string | null
          candidate_kind: string
          candidate_value: string
          case_id: string
          confidence: number
          created_at: string
          designation_normalized: string
          droit_passage_currency: string | null
          droit_passage_unit: string | null
          droit_passage_value: number | null
          evidence: Json | null
          id: string
          is_current: boolean
          pad_category: string | null
          rank: number | null
          rejection_reason: string | null
          score: number | null
          source: string
          source_fact_id: string | null
          status: string
          supersedes_id: string | null
          updated_at: string
          validated_at: string | null
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          article_id?: string | null
          candidate_kind: string
          candidate_value: string
          case_id: string
          confidence?: number
          created_at?: string
          designation_normalized: string
          droit_passage_currency?: string | null
          droit_passage_unit?: string | null
          droit_passage_value?: number | null
          evidence?: Json | null
          id?: string
          is_current?: boolean
          pad_category?: string | null
          rank?: number | null
          rejection_reason?: string | null
          score?: number | null
          source: string
          source_fact_id?: string | null
          status?: string
          supersedes_id?: string | null
          updated_at?: string
          validated_at?: string | null
          validated_by?: string | null
        }
        Update: {
          article_id?: string | null
          candidate_kind?: string
          candidate_value?: string
          case_id?: string
          confidence?: number
          created_at?: string
          designation_normalized?: string
          droit_passage_currency?: string | null
          droit_passage_unit?: string | null
          droit_passage_value?: number | null
          evidence?: Json | null
          id?: string
          is_current?: boolean
          pad_category?: string | null
          rank?: number | null
          rejection_reason?: string | null
          score?: number | null
          source?: string
          source_fact_id?: string | null
          status?: string
          supersedes_id?: string | null
          updated_at?: string
          validated_at?: string | null
          validated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ccc_case_fk"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ccc_source_fact_fk"
            columns: ["source_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ccc_supersedes_fk"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "commodity_classification_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      commodity_designation_matches: {
        Row: {
          commodity_category_id: string | null
          created_at: string | null
          id: string
          is_validated: boolean | null
          match_method: string | null
          match_reason: string | null
          match_score: number | null
          normalized_term: string | null
          notes_operator: string | null
          observed_term: string
          pad_category_candidate: string | null
          source_document_id: string | null
          source_reference: string | null
          source_type: string | null
          updated_at: string | null
          validated_at: string | null
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          commodity_category_id?: string | null
          created_at?: string | null
          id?: string
          is_validated?: boolean | null
          match_method?: string | null
          match_reason?: string | null
          match_score?: number | null
          normalized_term?: string | null
          notes_operator?: string | null
          observed_term: string
          pad_category_candidate?: string | null
          source_document_id?: string | null
          source_reference?: string | null
          source_type?: string | null
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Update: {
          commodity_category_id?: string | null
          created_at?: string | null
          id?: string
          is_validated?: boolean | null
          match_method?: string | null
          match_reason?: string | null
          match_score?: number | null
          normalized_term?: string | null
          notes_operator?: string | null
          observed_term?: string
          pad_category_candidate?: string | null
          source_document_id?: string | null
          source_reference?: string | null
          source_type?: string | null
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "commodity_designation_matches_commodity_category_id_fkey"
            columns: ["commodity_category_id"]
            isOneToOne: false
            referencedRelation: "commodity_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commodity_designation_matches_source_document_id_fkey"
            columns: ["source_document_id"]
            isOneToOne: false
            referencedRelation: "case_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          company: string | null
          country: string | null
          created_at: string | null
          email: string
          id: string
          interaction_count: number | null
          is_trusted: boolean | null
          last_interaction_at: string | null
          name: string | null
          notes: string | null
          role: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company?: string | null
          country?: string | null
          created_at?: string | null
          email: string
          id?: string
          interaction_count?: number | null
          is_trusted?: boolean | null
          last_interaction_at?: string | null
          name?: string | null
          notes?: string | null
          role?: string | null
          updated_at?: string | null
        }
        Update: {
          company?: string | null
          country?: string | null
          created_at?: string | null
          email?: string
          id?: string
          interaction_count?: number | null
          is_trusted?: boolean | null
          last_interaction_at?: string | null
          name?: string | null
          notes?: string | null
          role?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      container_specifications: {
        Row: {
          created_at: string | null
          door_height_m: number
          door_width_m: number
          external_height_m: number
          external_length_m: number
          external_width_m: number
          id: string
          internal_height_m: number
          internal_length_m: number
          internal_volume_cbm: number
          internal_width_m: number
          is_high_cube: boolean | null
          is_open_top: boolean | null
          is_refrigerated: boolean | null
          length_ft: number
          max_gross_weight_kg: number
          max_payload_kg: number
          tare_weight_kg: number
          type_code: string
          type_name_en: string
          type_name_fr: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          door_height_m: number
          door_width_m: number
          external_height_m: number
          external_length_m: number
          external_width_m: number
          id?: string
          internal_height_m: number
          internal_length_m: number
          internal_volume_cbm: number
          internal_width_m: number
          is_high_cube?: boolean | null
          is_open_top?: boolean | null
          is_refrigerated?: boolean | null
          length_ft: number
          max_gross_weight_kg: number
          max_payload_kg: number
          tare_weight_kg: number
          type_code: string
          type_name_en: string
          type_name_fr: string
        }
        Update: {
          created_at?: string | null
          door_height_m?: number
          door_width_m?: number
          external_height_m?: number
          external_length_m?: number
          external_width_m?: number
          id?: string
          internal_height_m?: number
          internal_length_m?: number
          internal_volume_cbm?: number
          internal_width_m?: number
          is_high_cube?: boolean | null
          is_open_top?: boolean | null
          is_refrigerated?: boolean | null
          length_ft?: number
          max_gross_weight_kg?: number
          max_payload_kg?: number
          tare_weight_kg?: number
          type_code?: string
          type_name_en?: string
          type_name_fr?: string
        }
        Relationships: []
      }
      customs_regimes: {
        Row: {
          category: string | null
          code: string
          cosec: boolean | null
          created_at: string | null
          dd: boolean | null
          fixed_amount: number | null
          hors_bic: boolean | null
          hors_promad: boolean | null
          id: string
          is_active: boolean | null
          keywords: string[] | null
          name: string | null
          pcc: boolean | null
          pcs: boolean | null
          rs: boolean | null
          stx: boolean | null
          ta: boolean | null
          tin: boolean | null
          tpast: boolean | null
          tva: boolean | null
          updated_at: string | null
          use_case: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          code: string
          cosec?: boolean | null
          created_at?: string | null
          dd?: boolean | null
          fixed_amount?: number | null
          hors_bic?: boolean | null
          hors_promad?: boolean | null
          id?: string
          is_active?: boolean | null
          keywords?: string[] | null
          name?: string | null
          pcc?: boolean | null
          pcs?: boolean | null
          rs?: boolean | null
          stx?: boolean | null
          ta?: boolean | null
          tin?: boolean | null
          tpast?: boolean | null
          tva?: boolean | null
          updated_at?: string | null
          use_case?: string | null
        }
        Update: {
          category?: string | null
          code?: string
          cosec?: boolean | null
          created_at?: string | null
          dd?: boolean | null
          fixed_amount?: number | null
          hors_bic?: boolean | null
          hors_promad?: boolean | null
          id?: string
          is_active?: boolean | null
          keywords?: string[] | null
          name?: string | null
          pcc?: boolean | null
          pcs?: boolean | null
          rs?: boolean | null
          stx?: boolean | null
          ta?: boolean | null
          tin?: boolean | null
          tpast?: boolean | null
          tva?: boolean | null
          updated_at?: string | null
          use_case?: string | null
        }
        Relationships: []
      }
      decision_proposals: {
        Row: {
          case_id: string
          committed_at: string | null
          committed_by: string | null
          created_at: string
          decision_type: Database["public"]["Enums"]["decision_type"]
          facts_hash: string | null
          gaps_hash: string | null
          generated_at: string
          generated_by: string
          id: string
          options_json: NonNullable<Json>
          proposal_batch_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          committed_at?: string | null
          committed_by?: string | null
          created_at?: string
          decision_type: Database["public"]["Enums"]["decision_type"]
          facts_hash?: string | null
          gaps_hash?: string | null
          generated_at?: string
          generated_by?: string
          id?: string
          options_json: NonNullable<Json>
          proposal_batch_id?: string
        }
        Update: {
          case_id?: string
          committed_at?: string | null
          committed_by?: string | null
          created_at?: string
          decision_type?: Database["public"]["Enums"]["decision_type"]
          facts_hash?: string | null
          gaps_hash?: string | null
          generated_at?: string
          generated_by?: string
          id?: string
          options_json?: NonNullable<Json>
          proposal_batch_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_proposals_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_zones: {
        Row: {
          additional_days: number | null
          country: string
          created_at: string | null
          distance_from_port_km: number
          example_cities: string[] | null
          id: string
          is_active: boolean | null
          is_transit: boolean | null
          multiplier: number
          requires_special_permit: boolean | null
          zone_code: string
          zone_name: string
        }
        ComputedFields: never
        Insert: {
          additional_days?: number | null
          country?: string
          created_at?: string | null
          distance_from_port_km?: number
          example_cities?: string[] | null
          id?: string
          is_active?: boolean | null
          is_transit?: boolean | null
          multiplier?: number
          requires_special_permit?: boolean | null
          zone_code: string
          zone_name: string
        }
        Update: {
          additional_days?: number | null
          country?: string
          created_at?: string | null
          distance_from_port_km?: number
          example_cities?: string[] | null
          id?: string
          is_active?: boolean | null
          is_transit?: boolean | null
          multiplier?: number
          requires_special_permit?: boolean | null
          zone_code?: string
          zone_name?: string
        }
        Relationships: []
      }
      demurrage_rates: {
        Row: {
          carrier: string
          container_type: string
          created_at: string | null
          currency: string
          day_1_7_rate: number
          day_15_plus_rate: number
          day_8_14_rate: number
          effective_date: string
          expiry_date: string | null
          free_days_export: number
          free_days_import: number
          id: string
          is_active: boolean | null
          notes: string | null
          source_document: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          carrier: string
          container_type?: string
          created_at?: string | null
          currency?: string
          day_1_7_rate?: number
          day_15_plus_rate?: number
          day_8_14_rate?: number
          effective_date?: string
          expiry_date?: string | null
          free_days_export?: number
          free_days_import?: number
          id?: string
          is_active?: boolean | null
          notes?: string | null
          source_document?: string | null
          updated_at?: string | null
        }
        Update: {
          carrier?: string
          container_type?: string
          created_at?: string | null
          currency?: string
          day_1_7_rate?: number
          day_15_plus_rate?: number
          day_8_14_rate?: number
          effective_date?: string
          expiry_date?: string | null
          free_days_export?: number
          free_days_import?: number
          id?: string
          is_active?: boolean | null
          notes?: string | null
          source_document?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      demurrage_tiers: {
        Row: {
          created_at: string | null
          currency: string
          day_from: number
          day_to: number | null
          demurrage_rate_id: string
          evidence_level: string
          id: string
          notes: string | null
          rate_per_day: number
          source_document: string | null
          tier_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          currency: string
          day_from: number
          day_to?: number | null
          demurrage_rate_id: string
          evidence_level?: string
          id?: string
          notes?: string | null
          rate_per_day: number
          source_document?: string | null
          tier_order: number
        }
        Update: {
          created_at?: string | null
          currency?: string
          day_from?: number
          day_to?: number | null
          demurrage_rate_id?: string
          evidence_level?: string
          id?: string
          notes?: string | null
          rate_per_day?: number
          source_document?: string | null
          tier_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "demurrage_tiers_demurrage_rate_id_fkey"
            columns: ["demurrage_rate_id"]
            isOneToOne: false
            referencedRelation: "demurrage_rates"
            referencedColumns: ["id"]
          },
        ]
      }
      destination_terminal_rates: {
        Row: {
          calculation_method: string | null
          charge_code: string
          charge_name: string
          country: string
          created_at: string | null
          currency: string | null
          effective_date: string | null
          id: string
          is_active: boolean | null
          notes: string | null
          rate_fixed: number | null
          rate_per_cnt: number | null
          rate_per_tonne: number | null
          rate_per_truck: number | null
          source_document: string | null
          terminal_name: string
        }
        ComputedFields: never
        Insert: {
          calculation_method?: string | null
          charge_code: string
          charge_name: string
          country: string
          created_at?: string | null
          currency?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          rate_fixed?: number | null
          rate_per_cnt?: number | null
          rate_per_tonne?: number | null
          rate_per_truck?: number | null
          source_document?: string | null
          terminal_name: string
        }
        Update: {
          calculation_method?: string | null
          charge_code?: string
          charge_name?: string
          country?: string
          created_at?: string | null
          currency?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          rate_fixed?: number | null
          rate_per_cnt?: number | null
          rate_per_tonne?: number | null
          rate_per_truck?: number | null
          source_document?: string | null
          terminal_name?: string
        }
        Relationships: []
      }
      documents: {
        Row: {
          content_text: string | null
          created_at: string | null
          email_date: string | null
          email_from: string | null
          email_subject: string | null
          extracted_data: Json | null
          file_size: number | null
          file_type: string
          filename: string
          id: string
          source: string | null
          tags: string[] | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          content_text?: string | null
          created_at?: string | null
          email_date?: string | null
          email_from?: string | null
          email_subject?: string | null
          extracted_data?: Json | null
          file_size?: number | null
          file_type: string
          filename: string
          id?: string
          source?: string | null
          tags?: string[] | null
          updated_at?: string | null
        }
        Update: {
          content_text?: string | null
          created_at?: string | null
          email_date?: string | null
          email_from?: string | null
          email_subject?: string | null
          extracted_data?: Json | null
          file_size?: number | null
          file_type?: string
          filename?: string
          id?: string
          source?: string | null
          tags?: string[] | null
          updated_at?: string | null
        }
        Relationships: []
      }
      email_attachments: {
        Row: {
          analysis_claimed_at: string | null
          content_type: string | null
          created_at: string | null
          email_id: string | null
          extracted_data: Json | null
          extracted_text: string | null
          filename: string
          id: string
          is_analyzed: boolean | null
          size: number | null
          storage_path: string | null
        }
        ComputedFields: never
        Insert: {
          analysis_claimed_at?: string | null
          content_type?: string | null
          created_at?: string | null
          email_id?: string | null
          extracted_data?: Json | null
          extracted_text?: string | null
          filename: string
          id?: string
          is_analyzed?: boolean | null
          size?: number | null
          storage_path?: string | null
        }
        Update: {
          analysis_claimed_at?: string | null
          content_type?: string | null
          created_at?: string | null
          email_id?: string | null
          extracted_data?: Json | null
          extracted_text?: string | null
          filename?: string
          id?: string
          is_analyzed?: boolean | null
          size?: number | null
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_attachments_email_id_fkey"
            columns: ["email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      email_configs: {
        Row: {
          created_at: string | null
          folder: string | null
          host: string
          id: string
          is_active: boolean | null
          last_sync_at: string | null
          name: string
          password_encrypted: string | null
          password_secret_id: string | null
          port: number
          use_ssl: boolean | null
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          folder?: string | null
          host: string
          id?: string
          is_active?: boolean | null
          last_sync_at?: string | null
          name: string
          password_encrypted?: string | null
          password_secret_id?: string | null
          port?: number
          use_ssl?: boolean | null
          username: string
        }
        Update: {
          created_at?: string | null
          folder?: string | null
          host?: string
          id?: string
          is_active?: boolean | null
          last_sync_at?: string | null
          name?: string
          password_encrypted?: string | null
          password_secret_id?: string | null
          port?: number
          use_ssl?: boolean | null
          username?: string
        }
        Relationships: []
      }
      email_drafts: {
        Row: {
          ai_generated: boolean | null
          body_html: string | null
          body_text: string | null
          cc_addresses: string[] | null
          created_at: string | null
          created_by: string | null
          id: string
          original_email_id: string | null
          quotation_version_id: string | null
          sent_at: string | null
          status: string | null
          subject: string
          to_addresses: string[]
        }
        ComputedFields: never
        Insert: {
          ai_generated?: boolean | null
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: string[] | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          original_email_id?: string | null
          quotation_version_id?: string | null
          sent_at?: string | null
          status?: string | null
          subject: string
          to_addresses: string[]
        }
        Update: {
          ai_generated?: boolean | null
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: string[] | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          original_email_id?: string | null
          quotation_version_id?: string | null
          sent_at?: string | null
          status?: string | null
          subject?: string
          to_addresses?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "email_drafts_original_email_id_fkey"
            columns: ["original_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_drafts_quotation_version_id_fkey"
            columns: ["quotation_version_id"]
            isOneToOne: false
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_drafts_version_fk"
            columns: ["quotation_version_id"]
            isOneToOne: false
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      email_imap_identities: {
        Row: {
          account: NonNullable<Json>
          config_id: string
          email_id: string
          evidence_ref: string | null
          imap_uid: number
          legacy_message_id: string | null
          mailbox: string
          message_id: string
          root_message_id: string
          source: string
          uid_validity: number
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          account: NonNullable<Json>
          config_id: string
          email_id: string
          evidence_ref?: string | null
          imap_uid: number
          legacy_message_id?: string | null
          mailbox: string
          message_id: string
          root_message_id: string
          source: string
          uid_validity: number
          verified_at?: string
        }
        Update: {
          account?: NonNullable<Json>
          config_id?: string
          email_id?: string
          evidence_ref?: string | null
          imap_uid?: number
          legacy_message_id?: string | null
          mailbox?: string
          message_id?: string
          root_message_id?: string
          source?: string
          uid_validity?: number
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_imap_identities_config_id_fkey"
            columns: ["config_id"]
            isOneToOne: false
            referencedRelation: "email_configs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_imap_identities_email_id_fkey"
            columns: ["email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      email_threads: {
        Row: {
          client_company: string | null
          client_email: string | null
          created_at: string | null
          email_count: number | null
          first_message_at: string | null
          id: string
          is_quotation_thread: boolean | null
          last_message_at: string | null
          our_role: string | null
          participants: Json | null
          partner_email: string | null
          project_name: string | null
          root_message_id: string | null
          status: string | null
          subject_normalized: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_company?: string | null
          client_email?: string | null
          created_at?: string | null
          email_count?: number | null
          first_message_at?: string | null
          id?: string
          is_quotation_thread?: boolean | null
          last_message_at?: string | null
          our_role?: string | null
          participants?: Json | null
          partner_email?: string | null
          project_name?: string | null
          root_message_id?: string | null
          status?: string | null
          subject_normalized: string
          updated_at?: string | null
        }
        Update: {
          client_company?: string | null
          client_email?: string | null
          created_at?: string | null
          email_count?: number | null
          first_message_at?: string | null
          id?: string
          is_quotation_thread?: boolean | null
          last_message_at?: string | null
          our_role?: string | null
          participants?: Json | null
          partner_email?: string | null
          project_name?: string | null
          root_message_id?: string | null
          status?: string | null
          subject_normalized?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      emails: {
        Row: {
          body_capture_mode: string
          body_html: string | null
          body_text: string | null
          cc_addresses: string[] | null
          created_at: string | null
          email_config_id: string | null
          extracted_data: Json | null
          from_address: string
          id: string
          is_quotation_request: boolean | null
          is_read: boolean | null
          message_id: string
          received_at: string | null
          sent_at: string | null
          subject: string | null
          thread_id: string | null
          thread_ref: string | null
          to_addresses: string[]
        }
        ComputedFields: never
        Insert: {
          body_capture_mode?: string
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: string[] | null
          created_at?: string | null
          email_config_id?: string | null
          extracted_data?: Json | null
          from_address: string
          id?: string
          is_quotation_request?: boolean | null
          is_read?: boolean | null
          message_id: string
          received_at?: string | null
          sent_at?: string | null
          subject?: string | null
          thread_id?: string | null
          thread_ref?: string | null
          to_addresses: string[]
        }
        Update: {
          body_capture_mode?: string
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: string[] | null
          created_at?: string | null
          email_config_id?: string | null
          extracted_data?: Json | null
          from_address?: string
          id?: string
          is_quotation_request?: boolean | null
          is_read?: boolean | null
          message_id?: string
          received_at?: string | null
          sent_at?: string | null
          subject?: string | null
          thread_id?: string | null
          thread_ref?: string | null
          to_addresses?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "emails_email_config_id_fkey"
            columns: ["email_config_id"]
            isOneToOne: false
            referencedRelation: "email_configs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_thread_ref_fkey"
            columns: ["thread_ref"]
            isOneToOne: false
            referencedRelation: "email_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      exceptional_transport_categories: {
        Row: {
          authorization_required: boolean | null
          category_id: string
          category_name: string
          created_at: string | null
          escort_type: string
          estimated_escort_cost_fcfa: number | null
          id: string
          length_max_m: number | null
          length_min_m: number | null
          notes: string | null
          weight_max_t: number | null
          weight_min_t: number | null
          width_max_m: number | null
          width_min_m: number | null
        }
        ComputedFields: never
        Insert: {
          authorization_required?: boolean | null
          category_id: string
          category_name: string
          created_at?: string | null
          escort_type: string
          estimated_escort_cost_fcfa?: number | null
          id?: string
          length_max_m?: number | null
          length_min_m?: number | null
          notes?: string | null
          weight_max_t?: number | null
          weight_min_t?: number | null
          width_max_m?: number | null
          width_min_m?: number | null
        }
        Update: {
          authorization_required?: boolean | null
          category_id?: string
          category_name?: string
          created_at?: string | null
          escort_type?: string
          estimated_escort_cost_fcfa?: number | null
          id?: string
          length_max_m?: number | null
          length_min_m?: number | null
          notes?: string | null
          weight_max_t?: number | null
          weight_min_t?: number | null
          width_max_m?: number | null
          width_min_m?: number | null
        }
        Relationships: []
      }
      exchange_rates: {
        Row: {
          created_at: string | null
          currency_code: string
          id: string
          rate_to_xof: number
          source: string
          updated_at: string | null
          updated_by: string | null
          valid_from: string
          valid_until: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          currency_code: string
          id?: string
          rate_to_xof: number
          source?: string
          updated_at?: string | null
          updated_by?: string | null
          valid_from: string
          valid_until: string
        }
        Update: {
          created_at?: string | null
          currency_code?: string
          id?: string
          rate_to_xof?: number
          source?: string
          updated_at?: string | null
          updated_by?: string | null
          valid_from?: string
          valid_until?: string
        }
        Relationships: []
      }
      expert_profiles: {
        Row: {
          communication_style: Json | null
          created_at: string
          email: string
          expertise: string[] | null
          id: string
          is_primary: boolean | null
          last_learned_at: string | null
          learned_from_count: number | null
          name: string
          quotation_templates: Json | null
          response_patterns: Json | null
          role: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          communication_style?: Json | null
          created_at?: string
          email: string
          expertise?: string[] | null
          id?: string
          is_primary?: boolean | null
          last_learned_at?: string | null
          learned_from_count?: number | null
          name: string
          quotation_templates?: Json | null
          response_patterns?: Json | null
          role?: string | null
          updated_at?: string
        }
        Update: {
          communication_style?: Json | null
          created_at?: string
          email?: string
          expertise?: string[] | null
          id?: string
          is_primary?: boolean | null
          last_learned_at?: string | null
          learned_from_count?: number | null
          name?: string
          quotation_templates?: Json | null
          response_patterns?: Json | null
          role?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      external_quote_requests: {
        Row: {
          case_id: string
          created_at: string
          created_by: string | null
          due_at: string | null
          email_draft_id: string | null
          email_sent_at: string | null
          id: string
          is_selected: boolean
          partner_email: string | null
          partner_name: string
          purpose: string
          purpose_detail: string | null
          related_lot_index: number | null
          selected_at: string | null
          sent_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by?: string | null
          due_at?: string | null
          email_draft_id?: string | null
          email_sent_at?: string | null
          id?: string
          is_selected?: boolean
          partner_email?: string | null
          partner_name: string
          purpose: string
          purpose_detail?: string | null
          related_lot_index?: number | null
          selected_at?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string | null
          due_at?: string | null
          email_draft_id?: string | null
          email_sent_at?: string | null
          id?: string
          is_selected?: boolean
          partner_email?: string | null
          partner_name?: string
          purpose?: string
          purpose_detail?: string | null
          related_lot_index?: number | null
          selected_at?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_quote_requests_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_quote_requests_email_draft_id_fkey"
            columns: ["email_draft_id"]
            isOneToOne: false
            referencedRelation: "email_drafts"
            referencedColumns: ["id"]
          },
        ]
      }
      external_quote_response_facts: {
        Row: {
          case_id: string
          confidence: number
          created_at: string
          currency: string | null
          fact_key: string
          id: string
          injected_fact_id: string | null
          proposed_value_number: number | null
          proposed_value_text: string | null
          request_id: string
          response_id: string
          source_excerpt: string | null
          validated_at: string | null
          validated_by: string | null
          validation_status: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence?: number
          created_at?: string
          currency?: string | null
          fact_key: string
          id?: string
          injected_fact_id?: string | null
          proposed_value_number?: number | null
          proposed_value_text?: string | null
          request_id: string
          response_id: string
          source_excerpt?: string | null
          validated_at?: string | null
          validated_by?: string | null
          validation_status?: string
        }
        Update: {
          case_id?: string
          confidence?: number
          created_at?: string
          currency?: string | null
          fact_key?: string
          id?: string
          injected_fact_id?: string | null
          proposed_value_number?: number | null
          proposed_value_text?: string | null
          request_id?: string
          response_id?: string
          source_excerpt?: string | null
          validated_at?: string | null
          validated_by?: string | null
          validation_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_quote_response_facts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_quote_response_facts_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "external_quote_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_quote_response_facts_response_id_fkey"
            columns: ["response_id"]
            isOneToOne: false
            referencedRelation: "external_quote_responses"
            referencedColumns: ["id"]
          },
        ]
      }
      external_quote_responses: {
        Row: {
          analyzed_at: string | null
          case_id: string
          created_at: string
          id: string
          raw_excerpt: string | null
          received_at: string
          request_id: string
          source_email_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          analyzed_at?: string | null
          case_id: string
          created_at?: string
          id?: string
          raw_excerpt?: string | null
          received_at?: string
          request_id: string
          source_email_id?: string | null
          status?: string
        }
        Update: {
          analyzed_at?: string | null
          case_id?: string
          created_at?: string
          id?: string
          raw_excerpt?: string | null
          received_at?: string
          request_id?: string
          source_email_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_quote_responses_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_quote_responses_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "external_quote_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_quote_responses_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      fee_lines: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          description: string | null
          display_order: number
          id: string
          is_active: boolean
          label_fr: string
          missing_rule_behavior: string
          updated_at: string
          vat_applicable: boolean
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          label_fr: string
          missing_rule_behavior?: string
          updated_at?: string
          vat_applicable?: boolean
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          label_fr?: string
          missing_rule_behavior?: string
          updated_at?: string
          vat_applicable?: boolean
        }
        Relationships: []
      }
      fee_rules: {
        Row: {
          amount: number | null
          amount_20: number | null
          amount_40: number | null
          client_code: string | null
          container_family: string | null
          created_at: string
          created_by: string | null
          currency: string
          customs_regime_code: string | null
          dangerous_goods: boolean | null
          direction: string | null
          effective_from: string
          effective_to: string | null
          fee_line_id: string
          id: string
          is_active: boolean
          label: string | null
          max_amount: number | null
          method: string
          min_amount: number | null
          notes: string | null
          percent: number | null
          shipment_type: string | null
          source_reference: string | null
          supersedes_rule_id: string | null
          transport_mode: string | null
          updated_at: string
          value_basis: string | null
          value_max: number | null
          value_min: number | null
          weight_max_kg: number | null
          weight_min_kg: number | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          amount_20?: number | null
          amount_40?: number | null
          client_code?: string | null
          container_family?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          customs_regime_code?: string | null
          dangerous_goods?: boolean | null
          direction?: string | null
          effective_from?: string
          effective_to?: string | null
          fee_line_id: string
          id?: string
          is_active?: boolean
          label?: string | null
          max_amount?: number | null
          method: string
          min_amount?: number | null
          notes?: string | null
          percent?: number | null
          shipment_type?: string | null
          source_reference?: string | null
          supersedes_rule_id?: string | null
          transport_mode?: string | null
          updated_at?: string
          value_basis?: string | null
          value_max?: number | null
          value_min?: number | null
          weight_max_kg?: number | null
          weight_min_kg?: number | null
        }
        Update: {
          amount?: number | null
          amount_20?: number | null
          amount_40?: number | null
          client_code?: string | null
          container_family?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          customs_regime_code?: string | null
          dangerous_goods?: boolean | null
          direction?: string | null
          effective_from?: string
          effective_to?: string | null
          fee_line_id?: string
          id?: string
          is_active?: boolean
          label?: string | null
          max_amount?: number | null
          method?: string
          min_amount?: number | null
          notes?: string | null
          percent?: number | null
          shipment_type?: string | null
          source_reference?: string | null
          supersedes_rule_id?: string | null
          transport_mode?: string | null
          updated_at?: string
          value_basis?: string | null
          value_max?: number | null
          value_min?: number | null
          weight_max_kg?: number | null
          weight_min_kg?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "fee_rules_client_code_fkey"
            columns: ["client_code"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "fee_rules_fee_line_id_fkey"
            columns: ["fee_line_id"]
            isOneToOne: false
            referencedRelation: "fee_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_rules_supersedes_rule_id_fkey"
            columns: ["supersedes_rule_id"]
            isOneToOne: false
            referencedRelation: "fee_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      final_request_commands: {
        Row: {
          action: string
          actor_id: string
          case_id: string
          created_at: string
          fingerprint: string
          id: string
          request: NonNullable<Json>
          request_key: string
          response: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          case_id: string
          created_at?: string
          fingerprint: string
          id?: string
          request: NonNullable<Json>
          request_key: string
          response: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string
          case_id?: string
          created_at?: string
          fingerprint?: string
          id?: string
          request?: NonNullable<Json>
          request_key?: string
          response?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "final_request_commands_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      final_request_grant_events: {
        Row: {
          active: boolean
          actor_id: string
          created_at: string
          generation: number
          id: string
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active: boolean
          actor_id: string
          created_at?: string
          generation: number
          id?: string
          reason: string
          user_id: string
        }
        Update: {
          active?: boolean
          actor_id?: string
          created_at?: string
          generation?: number
          id?: string
          reason?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "final_request_grant_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "final_request_reviewer_grants"
            referencedColumns: ["user_id"]
          },
        ]
      }
      final_request_heads: {
        Row: {
          capture_id: string | null
          case_id: string
          generation: number
          review_event_id: string | null
          revision_id: string | null
        }
        ComputedFields: never
        Insert: {
          capture_id?: string | null
          case_id: string
          generation?: number
          review_event_id?: string | null
          revision_id?: string | null
        }
        Update: {
          capture_id?: string | null
          case_id?: string
          generation?: number
          review_event_id?: string | null
          revision_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "final_request_heads_case_id_capture_id_fkey"
            columns: ["case_id", "capture_id"]
            isOneToOne: false
            referencedRelation: "final_request_commands"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_heads_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: true
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "final_request_heads_case_id_review_event_id_fkey"
            columns: ["case_id", "review_event_id"]
            isOneToOne: false
            referencedRelation: "final_request_review_events"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_heads_case_id_revision_id_fkey"
            columns: ["case_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "final_request_revisions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      final_request_projection_commands: {
        Row: {
          action: string
          actor_id: string
          case_id: string
          created_at: string
          fingerprint: string
          id: string
          request: NonNullable<Json>
          request_key: string
          response: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          case_id: string
          created_at?: string
          fingerprint: string
          id?: string
          request: NonNullable<Json>
          request_key: string
          response: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string
          case_id?: string
          created_at?: string
          fingerprint?: string
          id?: string
          request?: NonNullable<Json>
          request_key?: string
          response?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "final_request_projection_commands_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      final_request_projections: {
        Row: {
          artifact: NonNullable<Json>
          artifact_hash: string
          capture_id: string
          case_id: string
          command_id: string
          created_at: string
          created_by: string
          head_generation: number
          id: string
          input_hash: string
          inventory_hash: string
          previous_id: string | null
          result_hash: string
          review_event_id: string
          revision_id: string
          state: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          artifact: NonNullable<Json>
          artifact_hash: string
          capture_id: string
          case_id: string
          command_id: string
          created_at?: string
          created_by: string
          head_generation: number
          id?: string
          input_hash: string
          inventory_hash: string
          previous_id?: string | null
          result_hash: string
          review_event_id: string
          revision_id: string
          state: string
          version_number: number
        }
        Update: {
          artifact?: NonNullable<Json>
          artifact_hash?: string
          capture_id?: string
          case_id?: string
          command_id?: string
          created_at?: string
          created_by?: string
          head_generation?: number
          id?: string
          input_hash?: string
          inventory_hash?: string
          previous_id?: string | null
          result_hash?: string
          review_event_id?: string
          revision_id?: string
          state?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "final_request_projections_case_id_capture_id_fkey"
            columns: ["case_id", "capture_id"]
            isOneToOne: false
            referencedRelation: "final_request_commands"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_projections_case_id_command_id_fkey"
            columns: ["case_id", "command_id"]
            isOneToOne: false
            referencedRelation: "final_request_projection_commands"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_projections_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "final_request_projections_case_id_previous_id_fkey"
            columns: ["case_id", "previous_id"]
            isOneToOne: false
            referencedRelation: "final_request_projections"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_projections_case_id_review_event_id_fkey"
            columns: ["case_id", "review_event_id"]
            isOneToOne: false
            referencedRelation: "final_request_review_events"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_projections_case_id_revision_id_fkey"
            columns: ["case_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "final_request_revisions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      final_request_review_events: {
        Row: {
          action: string
          actor_id: string
          candidate_ref: string | null
          case_id: string
          created_at: string
          generation: number
          id: string
          needs_fact_reconciliation: boolean
          previous_id: string | null
          reason: string
          revision_id: string
          target: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          candidate_ref?: string | null
          case_id: string
          created_at?: string
          generation: number
          id?: string
          needs_fact_reconciliation?: boolean
          previous_id?: string | null
          reason: string
          revision_id: string
          target: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string
          candidate_ref?: string | null
          case_id?: string
          created_at?: string
          generation?: number
          id?: string
          needs_fact_reconciliation?: boolean
          previous_id?: string | null
          reason?: string
          revision_id?: string
          target?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "final_request_review_events_case_id_previous_id_fkey"
            columns: ["case_id", "previous_id"]
            isOneToOne: false
            referencedRelation: "final_request_review_events"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_review_events_case_id_revision_id_fkey"
            columns: ["case_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "final_request_revisions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      final_request_reviewer_grants: {
        Row: {
          active: boolean
          changed_at: string
          changed_by: string
          generation: number
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active: boolean
          changed_at?: string
          changed_by: string
          generation: number
          reason: string
          user_id: string
        }
        Update: {
          active?: boolean
          changed_at?: string
          changed_by?: string
          generation?: number
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      final_request_revision_sources: {
        Row: {
          case_id: string
          revision_id: string
          source_version_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          revision_id: string
          source_version_id: string
        }
        Update: {
          case_id?: string
          revision_id?: string
          source_version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "final_request_revision_sources_case_id_revision_id_fkey"
            columns: ["case_id", "revision_id"]
            isOneToOne: false
            referencedRelation: "final_request_revisions"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_revision_sources_case_id_source_version_id_fkey"
            columns: ["case_id", "source_version_id"]
            isOneToOne: false
            referencedRelation: "final_request_source_versions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      final_request_revisions: {
        Row: {
          capture_id: string
          case_id: string
          created_at: string
          created_by: string
          id: string
          input: NonNullable<Json>
          input_hash: string
          limitations: NonNullable<Json>
          parent_id: string | null
          raw_result: NonNullable<Json>
          resolver_version: string
          result_hash: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          capture_id: string
          case_id: string
          created_at?: string
          created_by: string
          id?: string
          input: NonNullable<Json>
          input_hash: string
          limitations: NonNullable<Json>
          parent_id?: string | null
          raw_result: NonNullable<Json>
          resolver_version: string
          result_hash: string
          version_number: number
        }
        Update: {
          capture_id?: string
          case_id?: string
          created_at?: string
          created_by?: string
          id?: string
          input?: NonNullable<Json>
          input_hash?: string
          limitations?: NonNullable<Json>
          parent_id?: string | null
          raw_result?: NonNullable<Json>
          resolver_version?: string
          result_hash?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "final_request_revisions_case_id_capture_id_fkey"
            columns: ["case_id", "capture_id"]
            isOneToOne: false
            referencedRelation: "final_request_commands"
            referencedColumns: ["case_id", "id"]
          },
          {
            foreignKeyName: "final_request_revisions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "final_request_revisions_case_id_parent_id_fkey"
            columns: ["case_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "final_request_revisions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      final_request_source_versions: {
        Row: {
          attested_by: string | null
          author_role: string
          case_id: string
          completeness: string | null
          content_class: string
          created_at: string
          created_by: string
          id: string
          origin_id: string
          origin_kind: string
          previous_id: string | null
          reason: string | null
          sent_at: string | null
          source_data: NonNullable<Json>
          source_hash: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          attested_by?: string | null
          author_role?: string
          case_id: string
          completeness?: string | null
          content_class?: string
          created_at?: string
          created_by: string
          id?: string
          origin_id: string
          origin_kind: string
          previous_id?: string | null
          reason?: string | null
          sent_at?: string | null
          source_data: NonNullable<Json>
          source_hash: string
          version_number: number
        }
        Update: {
          attested_by?: string | null
          author_role?: string
          case_id?: string
          completeness?: string | null
          content_class?: string
          created_at?: string
          created_by?: string
          id?: string
          origin_id?: string
          origin_kind?: string
          previous_id?: string | null
          reason?: string | null
          sent_at?: string | null
          source_data?: NonNullable<Json>
          source_hash?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "final_request_source_versions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "final_request_source_versions_case_id_previous_id_fkey"
            columns: ["case_id", "previous_id"]
            isOneToOne: false
            referencedRelation: "final_request_source_versions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      fuel_price_tracking: {
        Row: {
          country: string
          created_at: string | null
          currency: string | null
          fuel_type: string | null
          id: string
          is_crisis_price: boolean | null
          notes: string | null
          price_per_liter: number
          recorded_date: string
          source: string | null
        }
        ComputedFields: never
        Insert: {
          country: string
          created_at?: string | null
          currency?: string | null
          fuel_type?: string | null
          id?: string
          is_crisis_price?: boolean | null
          notes?: string | null
          price_per_liter: number
          recorded_date: string
          source?: string | null
        }
        Update: {
          country?: string
          created_at?: string | null
          currency?: string | null
          fuel_type?: string | null
          id?: string
          is_crisis_price?: boolean | null
          notes?: string | null
          price_per_liter?: number
          recorded_date?: string
          source?: string | null
        }
        Relationships: []
      }
      generation_recipe_attempts: {
        Row: {
          actor_id: string
          case_id: string
          created_at: string
          draft_id: string | null
          email_id: string
          engine_verified: boolean | null
          fence: string
          grant_id: string
          id: string
          intent_hash: string
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          case_id: string
          created_at?: string
          draft_id?: string | null
          email_id: string
          engine_verified?: boolean | null
          fence: string
          grant_id: string
          id: string
          intent_hash: string
          state: string
          updated_at?: string
        }
        Update: {
          actor_id?: string
          case_id?: string
          created_at?: string
          draft_id?: string | null
          email_id?: string
          engine_verified?: boolean | null
          fence?: string
          grant_id?: string
          id?: string
          intent_hash?: string
          state?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "generation_recipe_attempts_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: true
            referencedRelation: "generation_recipe_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      generation_recipe_email_leases: {
        Row: {
          actor_id: string
          created_at: string
          email_id: string
          fence: string
          finished_at: string | null
          id: string
          state: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          email_id: string
          fence: string
          finished_at?: string | null
          id: string
          state: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          email_id?: string
          fence?: string
          finished_at?: string | null
          id?: string
          state?: string
        }
        Relationships: []
      }
      generation_recipe_grants: {
        Row: {
          actor_id: string
          case_id: string
          created_at: string
          email_id: string
          expires_at: string
          id: string
          intent_hash: string
          revoked_at: string | null
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          case_id: string
          created_at?: string
          email_id: string
          expires_at: string
          id: string
          intent_hash: string
          revoked_at?: string | null
          starts_at: string
        }
        Update: {
          actor_id?: string
          case_id?: string
          created_at?: string
          email_id?: string
          expires_at?: string
          id?: string
          intent_hash?: string
          revoked_at?: string | null
          starts_at?: string
        }
        Relationships: []
      }
      generation_recipe_quarantines: {
        Row: {
          case_id: string
          created_at: string
          created_by: string
          email_id: string
          reason: string
          resolution_ref: string | null
          resolved_at: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by: string
          email_id: string
          reason: string
          resolution_ref?: string | null
          resolved_at?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string
          email_id?: string
          reason?: string
          resolution_ref?: string | null
          resolved_at?: string | null
        }
        Relationships: []
      }
      historical_quotation_lines: {
        Row: {
          amount: number | null
          bloc: string | null
          category: string | null
          created_at: string | null
          currency: string | null
          description: string | null
          id: string
          quotation_id: string
          source_type: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          bloc?: string | null
          category?: string | null
          created_at?: string | null
          currency?: string | null
          description?: string | null
          id?: string
          quotation_id: string
          source_type?: string | null
        }
        Update: {
          amount?: number | null
          bloc?: string | null
          category?: string | null
          created_at?: string | null
          currency?: string | null
          description?: string | null
          id?: string
          quotation_id?: string
          source_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "historical_quotation_lines_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "historical_quotation_profiles"
            referencedColumns: ["quotation_id"]
          },
          {
            foreignKeyName: "historical_quotation_lines_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "historical_quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_quotation_metadata: {
        Row: {
          carrier: string | null
          container_count: number | null
          container_types: string[] | null
          created_at: string | null
          hs_code: string | null
          id: string
          notes: string | null
          quotation_id: string
          special_flags: Json | null
        }
        ComputedFields: never
        Insert: {
          carrier?: string | null
          container_count?: number | null
          container_types?: string[] | null
          created_at?: string | null
          hs_code?: string | null
          id?: string
          notes?: string | null
          quotation_id: string
          special_flags?: Json | null
        }
        Update: {
          carrier?: string | null
          container_count?: number | null
          container_types?: string[] | null
          created_at?: string | null
          hs_code?: string | null
          id?: string
          notes?: string | null
          quotation_id?: string
          special_flags?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "historical_quotation_metadata_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "historical_quotation_profiles"
            referencedColumns: ["quotation_id"]
          },
          {
            foreignKeyName: "historical_quotation_metadata_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "historical_quotations"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_quotations: {
        Row: {
          cargo_description: string | null
          client_name: string | null
          created_at: string | null
          currency: string | null
          destination_country: string | null
          final_destination: string | null
          id: string
          incoterm: string | null
          is_transit: boolean | null
          origin_country: string | null
          source_reference: string | null
          source_type: string
          total_value: number | null
          total_volume_cbm: number | null
          total_weight_kg: number | null
          transport_mode: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_description?: string | null
          client_name?: string | null
          created_at?: string | null
          currency?: string | null
          destination_country?: string | null
          final_destination?: string | null
          id?: string
          incoterm?: string | null
          is_transit?: boolean | null
          origin_country?: string | null
          source_reference?: string | null
          source_type: string
          total_value?: number | null
          total_volume_cbm?: number | null
          total_weight_kg?: number | null
          transport_mode?: string | null
        }
        Update: {
          cargo_description?: string | null
          client_name?: string | null
          created_at?: string | null
          currency?: string | null
          destination_country?: string | null
          final_destination?: string | null
          id?: string
          incoterm?: string | null
          is_transit?: boolean | null
          origin_country?: string | null
          source_reference?: string | null
          source_type?: string
          total_value?: number | null
          total_volume_cbm?: number | null
          total_weight_kg?: number | null
          transport_mode?: string | null
        }
        Relationships: []
      }
      holidays_pad: {
        Row: {
          created_at: string | null
          holiday_date: string
          id: string
          is_recurring: boolean | null
          name_en: string | null
          name_fr: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          holiday_date: string
          id?: string
          is_recurring?: boolean | null
          name_en?: string | null
          name_fr: string
        }
        Update: {
          created_at?: string | null
          holiday_date?: string
          id?: string
          is_recurring?: boolean | null
          name_en?: string | null
          name_fr?: string
        }
        Relationships: []
      }
      hs_codes: {
        Row: {
          bic: boolean | null
          chapter: number | null
          code: string
          code_normalized: string
          cosec: number | null
          created_at: string | null
          dd: number | null
          description: string | null
          id: string
          mercurialis: boolean | null
          nomenclature_evidence: Json | null
          pcc: number | null
          pcs: number | null
          ref: number | null
          rs: number | null
          surtaxe: number | null
          t_ciment: number | null
          t_conj: number | null
          t_para: number | null
          t_past: number | null
          ta: number | null
          tax_evidence: Json | null
          tax_profile_status: string
          tev: number | null
          tin: number | null
          tva: number | null
          uemoa: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          bic?: boolean | null
          chapter?: number | null
          code: string
          code_normalized: string
          cosec?: number | null
          created_at?: string | null
          dd?: number | null
          description?: string | null
          id?: string
          mercurialis?: boolean | null
          nomenclature_evidence?: Json | null
          pcc?: number | null
          pcs?: number | null
          ref?: number | null
          rs?: number | null
          surtaxe?: number | null
          t_ciment?: number | null
          t_conj?: number | null
          t_para?: number | null
          t_past?: number | null
          ta?: number | null
          tax_evidence?: Json | null
          tax_profile_status?: string
          tev?: number | null
          tin?: number | null
          tva?: number | null
          uemoa?: number | null
          updated_at?: string | null
        }
        Update: {
          bic?: boolean | null
          chapter?: number | null
          code?: string
          code_normalized?: string
          cosec?: number | null
          created_at?: string | null
          dd?: number | null
          description?: string | null
          id?: string
          mercurialis?: boolean | null
          nomenclature_evidence?: Json | null
          pcc?: number | null
          pcs?: number | null
          ref?: number | null
          rs?: number | null
          surtaxe?: number | null
          t_ciment?: number | null
          t_conj?: number | null
          t_para?: number | null
          t_past?: number | null
          ta?: number | null
          tax_evidence?: Json | null
          tax_profile_status?: string
          tev?: number | null
          tin?: number | null
          tva?: number | null
          uemoa?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      imo_classes: {
        Row: {
          class_code: string
          created_at: string
          description: string | null
          division: string | null
          examples: string[] | null
          handling_notes: string | null
          id: string
          max_stacking_height: number | null
          name_en: string
          name_fr: string
          placard_required: boolean
          port_surcharge_percent: number
          requires_imo_declaration: boolean
          requires_msds: boolean
          requires_segregation: boolean
          requires_special_storage: boolean
          storage_surcharge_percent: number
        }
        ComputedFields: never
        Insert: {
          class_code: string
          created_at?: string
          description?: string | null
          division?: string | null
          examples?: string[] | null
          handling_notes?: string | null
          id?: string
          max_stacking_height?: number | null
          name_en: string
          name_fr: string
          placard_required?: boolean
          port_surcharge_percent?: number
          requires_imo_declaration?: boolean
          requires_msds?: boolean
          requires_segregation?: boolean
          requires_special_storage?: boolean
          storage_surcharge_percent?: number
        }
        Update: {
          class_code?: string
          created_at?: string
          description?: string | null
          division?: string | null
          examples?: string[] | null
          handling_notes?: string | null
          id?: string
          max_stacking_height?: number | null
          name_en?: string
          name_fr?: string
          placard_required?: boolean
          port_surcharge_percent?: number
          requires_imo_declaration?: boolean
          requires_msds?: boolean
          requires_segregation?: boolean
          requires_special_storage?: boolean
          storage_surcharge_percent?: number
        }
        Relationships: []
      }
      imo_terminal_rules: {
        Row: {
          created_at: string
          document_version: string
          effective_date: string
          evidence_level: string
          firefighter_supervision: boolean | null
          id: string
          imdg_class: string
          loading_gate_in_hours_before_vessel: number | null
          notes: string | null
          pad_prior_approval: string | null
          source_document: string
          source_reference: string
          storage_max_days: number | null
          storage_regime: string
          transshipment_max_days: number | null
          un_numbers: number[]
          un_scope: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_version: string
          effective_date: string
          evidence_level?: string
          firefighter_supervision?: boolean | null
          id?: string
          imdg_class: string
          loading_gate_in_hours_before_vessel?: number | null
          notes?: string | null
          pad_prior_approval?: string | null
          source_document: string
          source_reference: string
          storage_max_days?: number | null
          storage_regime?: string
          transshipment_max_days?: number | null
          un_numbers?: number[]
          un_scope: string
        }
        Update: {
          created_at?: string
          document_version?: string
          effective_date?: string
          evidence_level?: string
          firefighter_supervision?: boolean | null
          id?: string
          imdg_class?: string
          loading_gate_in_hours_before_vessel?: number | null
          notes?: string | null
          pad_prior_approval?: string | null
          source_document?: string
          source_reference?: string
          storage_max_days?: number | null
          storage_regime?: string
          transshipment_max_days?: number | null
          un_numbers?: number[]
          un_scope?: string
        }
        Relationships: []
      }
      incoterms_reference: {
        Row: {
          buyer_pays_import_customs: boolean
          caf_calculation_method: string | null
          code: string
          created_at: string | null
          group_name: string
          id: string
          name_en: string
          name_fr: string
          notes_en: string | null
          notes_fr: string | null
          seller_pays_export_customs: boolean
          seller_pays_insurance: boolean
          seller_pays_loading: boolean
          seller_pays_transport: boolean
          seller_pays_unloading: boolean
          transfer_risk_point: string
          transport_modes: string
        }
        ComputedFields: never
        Insert: {
          buyer_pays_import_customs?: boolean
          caf_calculation_method?: string | null
          code: string
          created_at?: string | null
          group_name: string
          id?: string
          name_en: string
          name_fr: string
          notes_en?: string | null
          notes_fr?: string | null
          seller_pays_export_customs?: boolean
          seller_pays_insurance?: boolean
          seller_pays_loading?: boolean
          seller_pays_transport?: boolean
          seller_pays_unloading?: boolean
          transfer_risk_point: string
          transport_modes: string
        }
        Update: {
          buyer_pays_import_customs?: boolean
          caf_calculation_method?: string | null
          code?: string
          created_at?: string | null
          group_name?: string
          id?: string
          name_en?: string
          name_fr?: string
          notes_en?: string | null
          notes_fr?: string | null
          seller_pays_export_customs?: boolean
          seller_pays_insurance?: boolean
          seller_pays_loading?: boolean
          seller_pays_transport?: boolean
          seller_pays_unloading?: boolean
          transfer_risk_point?: string
          transport_modes?: string
        }
        Relationships: []
      }
      intake_fact_batches: {
        Row: {
          batch_key: string
          case_id: string
          created_at: string
          created_by: string
          id: string
          request: NonNullable<Json>
          response: NonNullable<Json>
          source_type: string
        }
        ComputedFields: never
        Insert: {
          batch_key: string
          case_id: string
          created_at?: string
          created_by: string
          id?: string
          request: NonNullable<Json>
          response: NonNullable<Json>
          source_type: string
        }
        Update: {
          batch_key?: string
          case_id?: string
          created_at?: string
          created_by?: string
          id?: string
          request?: NonNullable<Json>
          response?: NonNullable<Json>
          source_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "intake_fact_batches_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      known_business_contact_channels: {
        Row: {
          business_contact_id: string
          channel_type: string
          confidence_level: string
          contact_email: string | null
          contact_label: string | null
          created_at: string
          id: string
          is_active: boolean
          last_verified_at: string | null
          notes: string | null
          portal_url: string | null
          requires_account: boolean
          service_types: string[]
          source_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          business_contact_id: string
          channel_type: string
          confidence_level?: string
          contact_email?: string | null
          contact_label?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          last_verified_at?: string | null
          notes?: string | null
          portal_url?: string | null
          requires_account?: boolean
          service_types?: string[]
          source_url?: string | null
          updated_at?: string
        }
        Update: {
          business_contact_id?: string
          channel_type?: string
          confidence_level?: string
          contact_email?: string | null
          contact_label?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          last_verified_at?: string | null
          notes?: string | null
          portal_url?: string | null
          requires_account?: boolean
          service_types?: string[]
          source_url?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "known_business_contact_channels_business_contact_id_fkey"
            columns: ["business_contact_id"]
            isOneToOne: false
            referencedRelation: "known_business_contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      known_business_contacts: {
        Row: {
          client_code: string | null
          company_name: string
          contact_email: string | null
          country: string | null
          created_at: string | null
          default_role: string
          domain_pattern: string
          id: string
          is_active: boolean | null
          notes: string | null
          service_types: string[]
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_code?: string | null
          company_name: string
          contact_email?: string | null
          country?: string | null
          created_at?: string | null
          default_role: string
          domain_pattern: string
          id?: string
          is_active?: boolean | null
          notes?: string | null
          service_types?: string[]
          updated_at?: string | null
        }
        Update: {
          client_code?: string | null
          company_name?: string
          contact_email?: string | null
          country?: string | null
          created_at?: string | null
          default_role?: string
          domain_pattern?: string
          id?: string
          is_active?: boolean | null
          notes?: string | null
          service_types?: string[]
          updated_at?: string | null
        }
        Relationships: []
      }
      learned_knowledge: {
        Row: {
          category: string
          confidence: number | null
          created_at: string | null
          data: NonNullable<Json>
          description: string | null
          id: string
          is_validated: boolean | null
          knowledge_type: string | null
          last_used_at: string | null
          matching_criteria: Json | null
          name: string
          source_id: string | null
          source_type: string | null
          updated_at: string | null
          usage_count: number | null
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          confidence?: number | null
          created_at?: string | null
          data: NonNullable<Json>
          description?: string | null
          id?: string
          is_validated?: boolean | null
          knowledge_type?: string | null
          last_used_at?: string | null
          matching_criteria?: Json | null
          name: string
          source_id?: string | null
          source_type?: string | null
          updated_at?: string | null
          usage_count?: number | null
          valid_until?: string | null
        }
        Update: {
          category?: string
          confidence?: number | null
          created_at?: string | null
          data?: NonNullable<Json>
          description?: string | null
          id?: string
          is_validated?: boolean | null
          knowledge_type?: string | null
          last_used_at?: string | null
          matching_criteria?: Json | null
          name?: string
          source_id?: string | null
          source_type?: string | null
          updated_at?: string | null
          usage_count?: number | null
          valid_until?: string | null
        }
        Relationships: []
      }
      lifting_equipment: {
        Row: {
          axle_count: number | null
          boom_length_m: number | null
          brand: string
          capacity_at_radius_t: Json | null
          capacity_t: number
          category: string
          created_at: string | null
          equipment_id: string
          id: string
          is_available_port_dakar: boolean | null
          is_available_west_africa: boolean | null
          max_height_m: number | null
          min_radius_m: number | null
          model: string
          notes: string | null
          origin_country: string | null
          price_category: string | null
          reach_rows: number | null
          stacking_height: number | null
        }
        ComputedFields: never
        Insert: {
          axle_count?: number | null
          boom_length_m?: number | null
          brand: string
          capacity_at_radius_t?: Json | null
          capacity_t: number
          category: string
          created_at?: string | null
          equipment_id: string
          id?: string
          is_available_port_dakar?: boolean | null
          is_available_west_africa?: boolean | null
          max_height_m?: number | null
          min_radius_m?: number | null
          model: string
          notes?: string | null
          origin_country?: string | null
          price_category?: string | null
          reach_rows?: number | null
          stacking_height?: number | null
        }
        Update: {
          axle_count?: number | null
          boom_length_m?: number | null
          brand?: string
          capacity_at_radius_t?: Json | null
          capacity_t?: number
          category?: string
          created_at?: string | null
          equipment_id?: string
          id?: string
          is_available_port_dakar?: boolean | null
          is_available_west_africa?: boolean | null
          max_height_m?: number | null
          min_radius_m?: number | null
          model?: string
          notes?: string | null
          origin_country?: string | null
          price_category?: string | null
          reach_rows?: number | null
          stacking_height?: number | null
        }
        Relationships: []
      }
      local_transport_rates: {
        Row: {
          cargo_category: string | null
          client_code: string | null
          container_type: string
          created_at: string | null
          destination: string
          evidence_level: string | null
          id: string
          is_active: boolean | null
          notes: string | null
          origin: string
          provider: string | null
          rate_amount: number
          rate_currency: string | null
          rate_includes: string[] | null
          source_attachment_id: string | null
          source_document: string | null
          updated_at: string | null
          validity_end: string | null
          validity_start: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_category?: string | null
          client_code?: string | null
          container_type: string
          created_at?: string | null
          destination: string
          evidence_level?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          origin?: string
          provider?: string | null
          rate_amount: number
          rate_currency?: string | null
          rate_includes?: string[] | null
          source_attachment_id?: string | null
          source_document?: string | null
          updated_at?: string | null
          validity_end?: string | null
          validity_start?: string | null
        }
        Update: {
          cargo_category?: string | null
          client_code?: string | null
          container_type?: string
          created_at?: string | null
          destination?: string
          evidence_level?: string | null
          id?: string
          is_active?: boolean | null
          notes?: string | null
          origin?: string
          provider?: string | null
          rate_amount?: number
          rate_currency?: string | null
          rate_includes?: string[] | null
          source_attachment_id?: string | null
          source_document?: string | null
          updated_at?: string | null
          validity_end?: string | null
          validity_start?: string | null
        }
        Relationships: []
      }
      location_aliases: {
        Row: {
          alias_text: string
          created_at: string
          created_by: string | null
          id: string
          location_id: string
          normalized_alias: string
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          alias_text: string
          created_at?: string
          created_by?: string | null
          id?: string
          location_id: string
          normalized_alias: string
          validated_by?: string | null
        }
        Update: {
          alias_text?: string
          created_at?: string
          created_by?: string | null
          id?: string
          location_id?: string
          normalized_alias?: string
          validated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "location_aliases_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations_reference"
            referencedColumns: ["id"]
          },
        ]
      }
      locations_reference: {
        Row: {
          canonical_name: string
          city: string | null
          country_code: string
          country_name: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          location_type: string
          source: string | null
          validated_at: string | null
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          canonical_name: string
          city?: string | null
          country_code: string
          country_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          location_type: string
          source?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Update: {
          canonical_name?: string
          city?: string | null
          country_code?: string
          country_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          location_type?: string
          source?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Relationships: []
      }
      mali_transport_zones: {
        Row: {
          alternative_route: string | null
          alternative_route_km: number | null
          country: string | null
          created_at: string | null
          distance_from_dakar_km: number
          estimated_transit_days: number | null
          id: string
          is_accessible: boolean | null
          last_security_update: string | null
          region: string
          route_description: string | null
          security_level: string | null
          security_surcharge_percent: number | null
          updated_at: string | null
          zone_name: string
        }
        ComputedFields: never
        Insert: {
          alternative_route?: string | null
          alternative_route_km?: number | null
          country?: string | null
          created_at?: string | null
          distance_from_dakar_km: number
          estimated_transit_days?: number | null
          id?: string
          is_accessible?: boolean | null
          last_security_update?: string | null
          region: string
          route_description?: string | null
          security_level?: string | null
          security_surcharge_percent?: number | null
          updated_at?: string | null
          zone_name: string
        }
        Update: {
          alternative_route?: string | null
          alternative_route_km?: number | null
          country?: string | null
          created_at?: string | null
          distance_from_dakar_km?: number
          estimated_transit_days?: number | null
          id?: string
          is_accessible?: boolean | null
          last_security_update?: string | null
          region?: string
          route_description?: string | null
          security_level?: string | null
          security_surcharge_percent?: number | null
          updated_at?: string | null
          zone_name?: string
        }
        Relationships: []
      }
      maritime_fee_decisions: {
        Row: {
          case_id: string
          created_at: string
          currency: string
          decided_amount_xof: number | null
          decided_by: string
          decision_action: string
          decision_key: string
          decision_source: string
          decision_version: number
          evidence_level: string
          id: string
          idempotency_key: string
          input_snapshot_hash: string
          justification: string
          proposal_category: string
          proposal_fingerprint: string
          proposal_id: string
          proposal_snapshot: NonNullable<Json>
          request_fingerprint: string
          source_reference: string
          suggested_amount_xof: number | null
          supersedes_id: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          currency?: string
          decided_amount_xof?: number | null
          decided_by: string
          decision_action: string
          decision_key: string
          decision_source: string
          decision_version: number
          evidence_level: string
          id?: string
          idempotency_key: string
          input_snapshot_hash: string
          justification: string
          proposal_category: string
          proposal_fingerprint: string
          proposal_id: string
          proposal_snapshot: NonNullable<Json>
          request_fingerprint: string
          source_reference: string
          suggested_amount_xof?: number | null
          supersedes_id?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          currency?: string
          decided_amount_xof?: number | null
          decided_by?: string
          decision_action?: string
          decision_key?: string
          decision_source?: string
          decision_version?: number
          evidence_level?: string
          id?: string
          idempotency_key?: string
          input_snapshot_hash?: string
          justification?: string
          proposal_category?: string
          proposal_fingerprint?: string
          proposal_id?: string
          proposal_snapshot?: NonNullable<Json>
          request_fingerprint?: string
          source_reference?: string
          suggested_amount_xof?: number | null
          supersedes_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maritime_fee_decisions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maritime_fee_decisions_supersedes_same_case"
            columns: ["case_id", "supersedes_id"]
            isOneToOne: false
            referencedRelation: "maritime_fee_decisions"
            referencedColumns: ["case_id", "id"]
          },
        ]
      }
      market_intelligence: {
        Row: {
          category: string
          content: string | null
          created_at: string
          detected_at: string
          id: string
          impact_level: string | null
          is_processed: boolean | null
          processed_at: string | null
          source: string
          summary: string | null
          title: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          content?: string | null
          created_at?: string
          detected_at?: string
          id?: string
          impact_level?: string | null
          is_processed?: boolean | null
          processed_at?: string | null
          source: string
          summary?: string | null
          title: string
          url?: string | null
        }
        Update: {
          category?: string
          content?: string | null
          created_at?: string
          detected_at?: string
          id?: string
          impact_level?: string | null
          is_processed?: boolean | null
          processed_at?: string | null
          source?: string
          summary?: string | null
          title?: string
          url?: string | null
        }
        Relationships: []
      }
      nst_cn_mappings: {
        Row: {
          cn_code: string
          cn_label: string | null
          created_at: string
          hs6_prefix: string | null
          id: string
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri: string | null
          target_uri: string | null
        }
        ComputedFields: never
        Insert: {
          cn_code: string
          cn_label?: string | null
          created_at?: string
          hs6_prefix?: string | null
          id?: string
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Update: {
          cn_code?: string
          cn_label?: string | null
          created_at?: string
          hs6_prefix?: string | null
          id?: string
          nst_group_code?: string
          source_id?: string
          source_row_number?: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nst_cn_mappings_nst_group_code_fkey"
            columns: ["nst_group_code"]
            isOneToOne: false
            referencedRelation: "nst_groups"
            referencedColumns: ["group_code"]
          },
          {
            foreignKeyName: "nst_cn_mappings_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "nst_mapping_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      nst_cpa_mappings: {
        Row: {
          cpa_code: string
          cpa_label: string | null
          created_at: string
          id: string
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri: string | null
          target_uri: string | null
        }
        ComputedFields: never
        Insert: {
          cpa_code: string
          cpa_label?: string | null
          created_at?: string
          id?: string
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Update: {
          cpa_code?: string
          cpa_label?: string | null
          created_at?: string
          id?: string
          nst_group_code?: string
          source_id?: string
          source_row_number?: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nst_cpa_mappings_nst_group_code_fkey"
            columns: ["nst_group_code"]
            isOneToOne: false
            referencedRelation: "nst_groups"
            referencedColumns: ["group_code"]
          },
          {
            foreignKeyName: "nst_cpa_mappings_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "nst_mapping_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      nst_divisions: {
        Row: {
          created_at: string
          division_code: string
          id: string
          label_en: string
          label_fr: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          division_code: string
          id?: string
          label_en: string
          label_fr?: string | null
        }
        Update: {
          created_at?: string
          division_code?: string
          id?: string
          label_en?: string
          label_fr?: string | null
        }
        Relationships: []
      }
      nst_groups: {
        Row: {
          created_at: string
          division_code: string
          group_code: string
          id: string
          label_en: string
          label_fr: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          division_code: string
          group_code: string
          id?: string
          label_en: string
          label_fr?: string | null
        }
        Update: {
          created_at?: string
          division_code?: string
          group_code?: string
          id?: string
          label_en?: string
          label_fr?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nst_groups_division_code_fkey"
            columns: ["division_code"]
            isOneToOne: false
            referencedRelation: "nst_divisions"
            referencedColumns: ["division_code"]
          },
        ]
      }
      nst_mapping_sources: {
        Row: {
          created_at: string
          id: string
          local_path: string | null
          phase: string
          row_count: number | null
          sha256_hash: string
          source_name: string
          source_type: string
          source_uri: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          local_path?: string | null
          phase: string
          row_count?: number | null
          sha256_hash: string
          source_name: string
          source_type: string
          source_uri?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          local_path?: string | null
          phase?: string
          row_count?: number | null
          sha256_hash?: string
          source_name?: string
          source_type?: string
          source_uri?: string | null
        }
        Relationships: []
      }
      nst_nhm_mappings: {
        Row: {
          created_at: string
          id: string
          nhm_code: string
          nhm_label: string | null
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri: string | null
          target_uri: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          nhm_code: string
          nhm_label?: string | null
          nst_group_code: string
          source_id: string
          source_row_number: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          nhm_code?: string
          nhm_label?: string | null
          nst_group_code?: string
          source_id?: string
          source_row_number?: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nst_nhm_mappings_nst_group_code_fkey"
            columns: ["nst_group_code"]
            isOneToOne: false
            referencedRelation: "nst_groups"
            referencedColumns: ["group_code"]
          },
          {
            foreignKeyName: "nst_nhm_mappings_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "nst_mapping_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      nstr_nst2007_mappings: {
        Row: {
          cn2008_code: string | null
          cpa2008_code: string | null
          created_at: string
          id: string
          is_quarantined: boolean
          nst2007_code: string
          nst2007_label: string | null
          nstr_chapter: string | null
          nstr_code: string | null
          nstr_label: string | null
          quarantine_reason: string | null
          source_id: string
          source_row_number: number
          source_uri: string | null
          target_uri: string | null
        }
        ComputedFields: never
        Insert: {
          cn2008_code?: string | null
          cpa2008_code?: string | null
          created_at?: string
          id?: string
          is_quarantined?: boolean
          nst2007_code: string
          nst2007_label?: string | null
          nstr_chapter?: string | null
          nstr_code?: string | null
          nstr_label?: string | null
          quarantine_reason?: string | null
          source_id: string
          source_row_number: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Update: {
          cn2008_code?: string | null
          cpa2008_code?: string | null
          created_at?: string
          id?: string
          is_quarantined?: boolean
          nst2007_code?: string
          nst2007_label?: string | null
          nstr_chapter?: string | null
          nstr_code?: string | null
          nstr_label?: string | null
          quarantine_reason?: string | null
          source_id?: string
          source_row_number?: number
          source_uri?: string | null
          target_uri?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nstr_nst2007_mappings_nst2007_code_fkey"
            columns: ["nst2007_code"]
            isOneToOne: false
            referencedRelation: "nst_groups"
            referencedColumns: ["group_code"]
          },
          {
            foreignKeyName: "nstr_nst2007_mappings_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "nst_mapping_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      operational_costs_senegal: {
        Row: {
          amount: number | null
          calculation_base: string | null
          condition_text: string | null
          cost_id: string
          cost_type: string
          created_at: string | null
          effective_date: string | null
          id: string
          is_active: boolean | null
          max_amount: number | null
          min_amount: number | null
          name_fr: string
          notes: string | null
          source: string | null
          unit: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          calculation_base?: string | null
          condition_text?: string | null
          cost_id: string
          cost_type: string
          created_at?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          name_fr: string
          notes?: string | null
          source?: string | null
          unit: string
        }
        Update: {
          amount?: number | null
          calculation_base?: string | null
          condition_text?: string | null
          cost_id?: string
          cost_type?: string
          created_at?: string | null
          effective_date?: string | null
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          name_fr?: string
          notes?: string | null
          source?: string | null
          unit?: string
        }
        Relationships: []
      }
      operator_decisions: {
        Row: {
          case_id: string
          created_at: string
          decided_at: string
          decided_by: string
          decision_type: Database["public"]["Enums"]["decision_type"]
          decision_version: number | null
          facts_hash: string | null
          gaps_hash: string | null
          id: string
          idempotency_key: string | null
          is_final: boolean
          override_reason: string | null
          override_value: string | null
          proposal_id: string
          selected_key: string
          superseded_by: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          decided_at?: string
          decided_by: string
          decision_type: Database["public"]["Enums"]["decision_type"]
          decision_version?: number | null
          facts_hash?: string | null
          gaps_hash?: string | null
          id?: string
          idempotency_key?: string | null
          is_final?: boolean
          override_reason?: string | null
          override_value?: string | null
          proposal_id: string
          selected_key: string
          superseded_by?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          decided_at?: string
          decided_by?: string
          decision_type?: Database["public"]["Enums"]["decision_type"]
          decision_version?: number | null
          facts_hash?: string | null
          gaps_hash?: string | null
          id?: string
          idempotency_key?: string | null
          is_final?: boolean
          override_reason?: string | null
          override_value?: string | null
          proposal_id?: string
          selected_key?: string
          superseded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "operator_decisions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operator_decisions_proposal_id_fkey"
            columns: ["proposal_id"]
            isOneToOne: false
            referencedRelation: "decision_proposals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operator_decisions_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "operator_decisions"
            referencedColumns: ["id"]
          },
        ]
      }
      pad_cn2008_mapping_v5_shadow: {
        Row: {
          cn2008_code: string | null
          cn2008_label: string | null
          cpa2008_code: string | null
          cpa2008_label: string | null
          created_at: string
          crosswalk_relationship: string
          id: string
          imported_at: string
          is_active: boolean
          nst2007_code: string | null
          nst2007_label: string | null
          nstr_label: string | null
          nstr3_code: string
          parent_nstr2: string
          row_key: string
          source_document: string
          source_hash: string
          source_reference: string | null
          source_version: string
          updated_at: string
          v5_category_source: string
          v5_confidence: number
          v5_decision: string
          v5_method: string
          v5_note: string | null
          v5_pad_category: string | null
          v5_requires_operator: boolean
        }
        ComputedFields: never
        Insert: {
          cn2008_code?: string | null
          cn2008_label?: string | null
          cpa2008_code?: string | null
          cpa2008_label?: string | null
          created_at?: string
          crosswalk_relationship: string
          id?: string
          imported_at?: string
          is_active?: boolean
          nst2007_code?: string | null
          nst2007_label?: string | null
          nstr_label?: string | null
          nstr3_code: string
          parent_nstr2: string
          row_key: string
          source_document?: string
          source_hash: string
          source_reference?: string | null
          source_version: string
          updated_at?: string
          v5_category_source: string
          v5_confidence: number
          v5_decision: string
          v5_method: string
          v5_note?: string | null
          v5_pad_category?: string | null
          v5_requires_operator: boolean
        }
        Update: {
          cn2008_code?: string | null
          cn2008_label?: string | null
          cpa2008_code?: string | null
          cpa2008_label?: string | null
          created_at?: string
          crosswalk_relationship?: string
          id?: string
          imported_at?: string
          is_active?: boolean
          nst2007_code?: string | null
          nst2007_label?: string | null
          nstr_label?: string | null
          nstr3_code?: string
          parent_nstr2?: string
          row_key?: string
          source_document?: string
          source_hash?: string
          source_reference?: string | null
          source_version?: string
          updated_at?: string
          v5_category_source?: string
          v5_confidence?: number
          v5_decision?: string
          v5_method?: string
          v5_note?: string | null
          v5_pad_category?: string | null
          v5_requires_operator?: boolean
        }
        Relationships: []
      }
      pad_designation_aliases: {
        Row: {
          bl_term: string
          commodity_category_id: string
          created_at: string
          id: string
          is_validated: boolean
          normalized_term: string
          pad_category: string
          source_reference: string | null
          source_type: string
          updated_at: string
          validated_at: string | null
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          bl_term: string
          commodity_category_id: string
          created_at?: string
          id?: string
          is_validated?: boolean
          normalized_term: string
          pad_category: string
          source_reference?: string | null
          source_type?: string
          updated_at?: string
          validated_at?: string | null
          validated_by?: string | null
        }
        Update: {
          bl_term?: string
          commodity_category_id?: string
          created_at?: string
          id?: string
          is_validated?: boolean
          normalized_term?: string
          pad_category?: string
          source_reference?: string | null
          source_type?: string
          updated_at?: string
          validated_at?: string | null
          validated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pad_designation_aliases_commodity_category_id_fkey"
            columns: ["commodity_category_id"]
            isOneToOne: false
            referencedRelation: "commodity_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      pad_group_confirmations: {
        Row: {
          action: string
          case_id: string
          category: string | null
          context_hash: string
          created_at: string
          decided_by: string
          decision_version: number
          id: string
          idempotency_key: string
          request_fingerprint: string
          scenario_id: string
          scope_hash: string
          source_reference: string
          total_weight_kg: number | null
          unit_ref: string
          weight_basis: string
          weight_reservation: string
          weight_source_reference: string
        }
        ComputedFields: never
        Insert: {
          action: string
          case_id: string
          category?: string | null
          context_hash: string
          created_at?: string
          decided_by: string
          decision_version: number
          id?: string
          idempotency_key: string
          request_fingerprint: string
          scenario_id: string
          scope_hash: string
          source_reference: string
          total_weight_kg?: number | null
          unit_ref: string
          weight_basis?: string
          weight_reservation?: string
          weight_source_reference: string
        }
        Update: {
          action?: string
          case_id?: string
          category?: string | null
          context_hash?: string
          created_at?: string
          decided_by?: string
          decision_version?: number
          id?: string
          idempotency_key?: string
          request_fingerprint?: string
          scenario_id?: string
          scope_hash?: string
          source_reference?: string
          total_weight_kg?: number | null
          unit_ref?: string
          weight_basis?: string
          weight_reservation?: string
          weight_source_reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "pad_group_confirmations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pad_group_confirmations_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      pad_nst_recommendation_rules: {
        Row: {
          confidence: number
          created_at: string
          evidence_level: string
          id: string
          is_active: boolean
          notes: string | null
          nst_code: string
          nst_level: string
          pad_category: string
          requires_operator_validation: boolean
          source_document: string | null
          source_reference: string | null
          updated_at: string
          validation_status: string
        }
        ComputedFields: never
        Insert: {
          confidence: number
          created_at?: string
          evidence_level: string
          id?: string
          is_active?: boolean
          notes?: string | null
          nst_code: string
          nst_level: string
          pad_category: string
          requires_operator_validation?: boolean
          source_document?: string | null
          source_reference?: string | null
          updated_at?: string
          validation_status?: string
        }
        Update: {
          confidence?: number
          created_at?: string
          evidence_level?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          nst_code?: string
          nst_level?: string
          pad_category?: string
          requires_operator_validation?: boolean
          source_document?: string | null
          source_reference?: string | null
          updated_at?: string
          validation_status?: string
        }
        Relationships: []
      }
      pad_recommendation_audit_log: {
        Row: {
          actor_user_id: string
          case_id: string | null
          confidence: number | null
          created_at: string
          dedupe_key: string
          event_payload: NonNullable<Json>
          event_type: string
          evidence_level: string | null
          id: string
          notes: string | null
          nst_code: string | null
          nst_level: string | null
          operator_comment: string | null
          operator_decision: string | null
          operator_pad_category: string | null
          recommended_pad_category: string | null
          related_event_id: string | null
          request_id: string
          requires_operator_confirmation: boolean
          rule_id: string | null
          source_document: string | null
          source_reference: string | null
          source_type: string | null
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          case_id?: string | null
          confidence?: number | null
          created_at?: string
          dedupe_key: string
          event_payload?: NonNullable<Json>
          event_type: string
          evidence_level?: string | null
          id?: string
          notes?: string | null
          nst_code?: string | null
          nst_level?: string | null
          operator_comment?: string | null
          operator_decision?: string | null
          operator_pad_category?: string | null
          recommended_pad_category?: string | null
          related_event_id?: string | null
          request_id: string
          requires_operator_confirmation?: boolean
          rule_id?: string | null
          source_document?: string | null
          source_reference?: string | null
          source_type?: string | null
        }
        Update: {
          actor_user_id?: string
          case_id?: string | null
          confidence?: number | null
          created_at?: string
          dedupe_key?: string
          event_payload?: NonNullable<Json>
          event_type?: string
          evidence_level?: string | null
          id?: string
          notes?: string | null
          nst_code?: string | null
          nst_level?: string | null
          operator_comment?: string | null
          operator_decision?: string | null
          operator_pad_category?: string | null
          recommended_pad_category?: string | null
          related_event_id?: string | null
          request_id?: string
          requires_operator_confirmation?: boolean
          rule_id?: string | null
          source_document?: string | null
          source_reference?: string | null
          source_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pad_recommendation_audit_log_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pad_recommendation_audit_log_related_event_id_fkey"
            columns: ["related_event_id"]
            isOneToOne: false
            referencedRelation: "pad_recommendation_audit_log"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pad_recommendation_audit_log_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "pad_nst_recommendation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      pad_weight_reconciliations: {
        Row: {
          action: string
          case_id: string
          confirmation_heads: NonNullable<Json>
          context_hash: string
          created_at: string
          decided_by: string
          decision_version: number
          id: string
          idempotency_key: string
          justification: string
          original_fact: NonNullable<Json>
          request_fingerprint: string
          reservation: string
          total_weight_kg: number
        }
        ComputedFields: never
        Insert: {
          action: string
          case_id: string
          confirmation_heads: NonNullable<Json>
          context_hash: string
          created_at?: string
          decided_by: string
          decision_version: number
          id?: string
          idempotency_key: string
          justification: string
          original_fact: NonNullable<Json>
          request_fingerprint: string
          reservation: string
          total_weight_kg: number
        }
        Update: {
          action?: string
          case_id?: string
          confirmation_heads?: NonNullable<Json>
          context_hash?: string
          created_at?: string
          decided_by?: string
          decision_version?: number
          id?: string
          idempotency_key?: string
          justification?: string
          original_fact?: NonNullable<Json>
          request_fingerprint?: string
          reservation?: string
          total_weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "pad_weight_reconciliations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      partner_response_suggestions: {
        Row: {
          case_id: string
          confidence_level: string
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          id: string
          reasons: NonNullable<Json>
          rejected_at: string | null
          rejected_by: string | null
          request_id: string
          score: number
          suggested_email_id: string
          suggestion_status: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence_level: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          reasons?: NonNullable<Json>
          rejected_at?: string | null
          rejected_by?: string | null
          request_id: string
          score?: number
          suggested_email_id: string
          suggestion_status?: string
        }
        Update: {
          case_id?: string
          confidence_level?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          reasons?: NonNullable<Json>
          rejected_at?: string | null
          rejected_by?: string | null
          request_id?: string
          score?: number
          suggested_email_id?: string
          suggestion_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "partner_response_suggestions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "partner_response_suggestions_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "external_quote_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "partner_response_suggestions_suggested_email_id_fkey"
            columns: ["suggested_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      port_tariffs: {
        Row: {
          amount: number
          cargo_type: string | null
          category: string
          classification: string
          created_at: string | null
          effective_date: string
          evidence_level: string | null
          expiry_date: string | null
          id: string
          is_active: boolean | null
          operation_type: string
          provider: string
          source_document: string | null
          surcharge_conditions: string | null
          surcharge_percent: number | null
          unit: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          cargo_type?: string | null
          category: string
          classification: string
          created_at?: string | null
          effective_date: string
          evidence_level?: string | null
          expiry_date?: string | null
          id?: string
          is_active?: boolean | null
          operation_type: string
          provider: string
          source_document?: string | null
          surcharge_conditions?: string | null
          surcharge_percent?: number | null
          unit?: string | null
          updated_at?: string | null
        }
        Update: {
          amount?: number
          cargo_type?: string | null
          category?: string
          classification?: string
          created_at?: string | null
          effective_date?: string
          evidence_level?: string | null
          expiry_date?: string | null
          id?: string
          is_active?: boolean | null
          operation_type?: string
          provider?: string
          source_document?: string | null
          surcharge_conditions?: string | null
          surcharge_percent?: number | null
          unit?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      pricing_client_overrides: {
        Row: {
          active: boolean
          base_price: number
          client_code: string
          created_at: string
          currency: string
          description: string | null
          id: string
          min_price: number
          mode_scope: string | null
          pricing_mode: string
          service_code: string
          valid_from: string | null
          valid_to: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          base_price?: number
          client_code: string
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          min_price?: number
          mode_scope?: string | null
          pricing_mode?: string
          service_code: string
          valid_from?: string | null
          valid_to?: string | null
        }
        Update: {
          active?: boolean
          base_price?: number
          client_code?: string
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          min_price?: number
          mode_scope?: string | null
          pricing_mode?: string
          service_code?: string
          valid_from?: string | null
          valid_to?: string | null
        }
        Relationships: []
      }
      pricing_customs_tiers: {
        Row: {
          active: boolean
          basis: string
          created_at: string
          currency: string
          id: string
          max_price: number | null
          max_value: number | null
          max_weight_kg: number | null
          min_price: number | null
          min_value: number | null
          min_weight_kg: number | null
          mode: string
          percent: number | null
          price: number | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          basis: string
          created_at?: string
          currency?: string
          id?: string
          max_price?: number | null
          max_value?: number | null
          max_weight_kg?: number | null
          min_price?: number | null
          min_value?: number | null
          min_weight_kg?: number | null
          mode: string
          percent?: number | null
          price?: number | null
        }
        Update: {
          active?: boolean
          basis?: string
          created_at?: string
          currency?: string
          id?: string
          max_price?: number | null
          max_value?: number | null
          max_weight_kg?: number | null
          min_price?: number | null
          min_value?: number | null
          min_weight_kg?: number | null
          mode?: string
          percent?: number | null
          price?: number | null
        }
        Relationships: []
      }
      pricing_modifiers: {
        Row: {
          active: boolean
          applies_to: string[] | null
          created_at: string
          id: string
          label: string
          modifier_code: string
          type: string
          value: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          applies_to?: string[] | null
          created_at?: string
          id?: string
          label: string
          modifier_code: string
          type: string
          value: number
        }
        Update: {
          active?: boolean
          applies_to?: string[] | null
          created_at?: string
          id?: string
          label?: string
          modifier_code?: string
          type?: string
          value?: number
        }
        Relationships: []
      }
      pricing_rate_cards: {
        Row: {
          confidence: number
          container_type: string | null
          corridor: string | null
          created_at: string | null
          currency: string
          destination_country: string | null
          destination_port: string | null
          effective_from: string | null
          effective_to: string | null
          id: string
          min_charge: number | null
          notes: string | null
          origin_country: string | null
          origin_port: string | null
          scope: string
          service_key: string
          source: string
          status: string | null
          tariff_document_id: string | null
          unit: string
          updated_at: string | null
          value: number
          weight_max_kg: number | null
          weight_min_kg: number | null
        }
        ComputedFields: never
        Insert: {
          confidence?: number
          container_type?: string | null
          corridor?: string | null
          created_at?: string | null
          currency?: string
          destination_country?: string | null
          destination_port?: string | null
          effective_from?: string | null
          effective_to?: string | null
          id?: string
          min_charge?: number | null
          notes?: string | null
          origin_country?: string | null
          origin_port?: string | null
          scope: string
          service_key: string
          source: string
          status?: string | null
          tariff_document_id?: string | null
          unit?: string
          updated_at?: string | null
          value: number
          weight_max_kg?: number | null
          weight_min_kg?: number | null
        }
        Update: {
          confidence?: number
          container_type?: string | null
          corridor?: string | null
          created_at?: string | null
          currency?: string
          destination_country?: string | null
          destination_port?: string | null
          effective_from?: string | null
          effective_to?: string | null
          id?: string
          min_charge?: number | null
          notes?: string | null
          origin_country?: string | null
          origin_port?: string | null
          scope?: string
          service_key?: string
          source?: string
          status?: string | null
          tariff_document_id?: string | null
          unit?: string
          updated_at?: string | null
          value?: number
          weight_max_kg?: number | null
          weight_min_kg?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pricing_rate_cards_tariff_document_id_fkey"
            columns: ["tariff_document_id"]
            isOneToOne: false
            referencedRelation: "tariff_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_runs: {
        Row: {
          case_id: string
          completed_at: string | null
          created_at: string | null
          created_by: string | null
          currency: string | null
          duration_ms: number | null
          engine_request: Json | null
          engine_response: Json | null
          engine_version: string | null
          error_message: string | null
          facts_snapshot: NonNullable<Json>
          id: string
          inputs_json: NonNullable<Json>
          outputs_json: Json | null
          run_number: number
          started_at: string | null
          status: string | null
          tariff_lines: Json | null
          tariff_sources: Json | null
          total_ht: number | null
          total_ttc: number | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          completed_at?: string | null
          created_at?: string | null
          created_by?: string | null
          currency?: string | null
          duration_ms?: number | null
          engine_request?: Json | null
          engine_response?: Json | null
          engine_version?: string | null
          error_message?: string | null
          facts_snapshot: NonNullable<Json>
          id?: string
          inputs_json: NonNullable<Json>
          outputs_json?: Json | null
          run_number?: number
          started_at?: string | null
          status?: string | null
          tariff_lines?: Json | null
          tariff_sources?: Json | null
          total_ht?: number | null
          total_ttc?: number | null
        }
        Update: {
          case_id?: string
          completed_at?: string | null
          created_at?: string | null
          created_by?: string | null
          currency?: string | null
          duration_ms?: number | null
          engine_request?: Json | null
          engine_response?: Json | null
          engine_version?: string | null
          error_message?: string | null
          facts_snapshot?: NonNullable<Json>
          id?: string
          inputs_json?: NonNullable<Json>
          outputs_json?: Json | null
          run_number?: number
          started_at?: string | null
          status?: string | null
          tariff_lines?: Json | null
          tariff_sources?: Json | null
          total_ht?: number | null
          total_ttc?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pricing_runs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_service_catalogue: {
        Row: {
          active: boolean
          base_price: number
          created_at: string
          currency: string
          description: string | null
          id: string
          min_price: number
          mode_scope: string | null
          pricing_mode: string
          service_code: string
          service_name: string
          unit_type: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          base_price?: number
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          min_price?: number
          mode_scope?: string | null
          pricing_mode?: string
          service_code: string
          service_name: string
          unit_type: string
        }
        Update: {
          active?: boolean
          base_price?: number
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          min_price?: number
          mode_scope?: string | null
          pricing_mode?: string
          service_code?: string
          service_name?: string
          unit_type?: string
        }
        Relationships: []
      }
      puzzle_jobs: {
        Row: {
          attachment_count: number | null
          attempt: number | null
          completed_at: string | null
          created_at: string | null
          created_by: string | null
          current_phase: string | null
          duration_ms: number | null
          email_count: number | null
          email_id: string | null
          emails_analyzed_ids: string[] | null
          error_message: string | null
          error_phase: string | null
          final_puzzle: Json | null
          id: string
          knowledge_stored: number | null
          last_heartbeat: string | null
          partial_results: Json | null
          phases_completed: string[] | null
          progress: number | null
          started_at: string | null
          status: string
          thread_id: string
        }
        ComputedFields: never
        Insert: {
          attachment_count?: number | null
          attempt?: number | null
          completed_at?: string | null
          created_at?: string | null
          created_by?: string | null
          current_phase?: string | null
          duration_ms?: number | null
          email_count?: number | null
          email_id?: string | null
          emails_analyzed_ids?: string[] | null
          error_message?: string | null
          error_phase?: string | null
          final_puzzle?: Json | null
          id?: string
          knowledge_stored?: number | null
          last_heartbeat?: string | null
          partial_results?: Json | null
          phases_completed?: string[] | null
          progress?: number | null
          started_at?: string | null
          status?: string
          thread_id: string
        }
        Update: {
          attachment_count?: number | null
          attempt?: number | null
          completed_at?: string | null
          created_at?: string | null
          created_by?: string | null
          current_phase?: string | null
          duration_ms?: number | null
          email_count?: number | null
          email_id?: string | null
          emails_analyzed_ids?: string[] | null
          error_message?: string | null
          error_phase?: string | null
          final_puzzle?: Json | null
          id?: string
          knowledge_stored?: number | null
          last_heartbeat?: string | null
          partial_results?: Json | null
          phases_completed?: string[] | null
          progress?: number | null
          started_at?: string | null
          status?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "puzzle_jobs_email_id_fkey"
            columns: ["email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "puzzle_jobs_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "email_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      quotation_clauses: {
        Row: {
          clause_code: string
          clause_content: string
          clause_title: string
          created_at: string | null
          destination_type: string
          id: string
          is_active: boolean | null
          is_exclusion: boolean | null
          is_warning: boolean | null
          sort_order: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clause_code: string
          clause_content: string
          clause_title: string
          created_at?: string | null
          destination_type: string
          id?: string
          is_active?: boolean | null
          is_exclusion?: boolean | null
          is_warning?: boolean | null
          sort_order?: number | null
          updated_at?: string | null
        }
        Update: {
          clause_code?: string
          clause_content?: string
          clause_title?: string
          created_at?: string | null
          destination_type?: string
          id?: string
          is_active?: boolean | null
          is_exclusion?: boolean | null
          is_warning?: boolean | null
          sort_order?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      quotation_documents: {
        Row: {
          created_at: string | null
          created_by: string | null
          document_type: string
          file_hash: string | null
          file_path: string
          file_size: number | null
          id: string
          quotation_id: string | null
          quotation_version_id: string | null
          root_quotation_id: string | null
          status: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          created_by?: string | null
          document_type: string
          file_hash?: string | null
          file_path: string
          file_size?: number | null
          id?: string
          quotation_id?: string | null
          quotation_version_id?: string | null
          root_quotation_id?: string | null
          status: string
          version: number
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          document_type?: string
          file_hash?: string | null
          file_path?: string
          file_size?: number | null
          id?: string
          quotation_id?: string | null
          quotation_version_id?: string | null
          root_quotation_id?: string | null
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotation_documents_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotation_history"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotation_documents_quotation_version_id_fkey"
            columns: ["quotation_version_id"]
            isOneToOne: false
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      quotation_history: {
        Row: {
          cargo_type: string
          client_company: string | null
          client_name: string | null
          container_types: string[] | null
          created_at: string
          created_by: string
          generated_at: string | null
          generated_snapshot: Json | null
          id: string
          incoterm: string | null
          margin_percent: number | null
          parent_quotation_id: string | null
          partner_company: string | null
          project_name: string | null
          quotation_lines: Json | null
          regulatory_info: Json | null
          root_quotation_id: string | null
          route_destination: string
          route_hash: string | null
          route_origin: string | null
          route_port: string | null
          source_attachment_id: string | null
          source_breakdown: Json | null
          source_email_id: string | null
          status: string | null
          tariff_lines: NonNullable<Json>
          total_amount: number | null
          total_currency: string | null
          updated_at: string
          version: number | null
          was_accepted: boolean | null
        }
        ComputedFields: never
        Insert: {
          cargo_type: string
          client_company?: string | null
          client_name?: string | null
          container_types?: string[] | null
          created_at?: string
          created_by?: string
          generated_at?: string | null
          generated_snapshot?: Json | null
          id?: string
          incoterm?: string | null
          margin_percent?: number | null
          parent_quotation_id?: string | null
          partner_company?: string | null
          project_name?: string | null
          quotation_lines?: Json | null
          regulatory_info?: Json | null
          root_quotation_id?: string | null
          route_destination: string
          route_hash?: never
          route_origin?: string | null
          route_port?: string | null
          source_attachment_id?: string | null
          source_breakdown?: Json | null
          source_email_id?: string | null
          status?: string | null
          tariff_lines?: NonNullable<Json>
          total_amount?: number | null
          total_currency?: string | null
          updated_at?: string
          version?: number | null
          was_accepted?: boolean | null
        }
        Update: {
          cargo_type?: string
          client_company?: string | null
          client_name?: string | null
          container_types?: string[] | null
          created_at?: string
          created_by?: string
          generated_at?: string | null
          generated_snapshot?: Json | null
          id?: string
          incoterm?: string | null
          margin_percent?: number | null
          parent_quotation_id?: string | null
          partner_company?: string | null
          project_name?: string | null
          quotation_lines?: Json | null
          regulatory_info?: Json | null
          root_quotation_id?: string | null
          route_destination?: string
          route_hash?: never
          route_origin?: string | null
          route_port?: string | null
          source_attachment_id?: string | null
          source_breakdown?: Json | null
          source_email_id?: string | null
          status?: string | null
          tariff_lines?: NonNullable<Json>
          total_amount?: number | null
          total_currency?: string | null
          updated_at?: string
          version?: number | null
          was_accepted?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "quotation_history_parent_quotation_id_fkey"
            columns: ["parent_quotation_id"]
            isOneToOne: false
            referencedRelation: "quotation_history"
            referencedColumns: ["id"]
          },
        ]
      }
      quotation_version_lines: {
        Row: {
          amount: number | null
          breakdown: Json | null
          created_at: string
          currency: string
          description: string | null
          id: string
          line_order: number
          quantity: number
          quotation_version_id: string
          service_code: string
          unit_price: number | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          breakdown?: Json | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          line_order?: number
          quantity?: number
          quotation_version_id: string
          service_code: string
          unit_price?: number | null
        }
        Update: {
          amount?: number | null
          breakdown?: Json | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          line_order?: number
          quantity?: number
          quotation_version_id?: string
          service_code?: string
          unit_price?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "quotation_version_lines_quotation_version_id_fkey"
            columns: ["quotation_version_id"]
            isOneToOne: false
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      quotation_versions: {
        Row: {
          case_id: string
          commercial_revision_id: string | null
          created_at: string
          created_by: string | null
          id: string
          is_selected: boolean
          pricing_run_id: string | null
          scenario_pricing_run_id: string | null
          snapshot: NonNullable<Json>
          source_kind: string
          status: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          case_id: string
          commercial_revision_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_selected?: boolean
          pricing_run_id?: string | null
          scenario_pricing_run_id?: string | null
          snapshot: NonNullable<Json>
          source_kind?: string
          status?: string
          version_number?: number
        }
        Update: {
          case_id?: string
          commercial_revision_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_selected?: boolean
          pricing_run_id?: string | null
          scenario_pricing_run_id?: string | null
          snapshot?: NonNullable<Json>
          source_kind?: string
          status?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotation_versions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotation_versions_commercial_revision_id_fkey"
            columns: ["commercial_revision_id"]
            isOneToOne: false
            referencedRelation: "quote_commercial_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotation_versions_pricing_run_id_fkey"
            columns: ["pricing_run_id"]
            isOneToOne: false
            referencedRelation: "pricing_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotation_versions_scenario_pricing_run_id_fkey"
            columns: ["scenario_pricing_run_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_pricing_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_cases: {
        Row: {
          assigned_to: string | null
          created_at: string | null
          created_by: string | null
          facts_count: number | null
          gaps_count: number | null
          id: string
          last_activity_at: string | null
          last_email_seen_at: string | null
          pricing_runs_count: number | null
          priority: string | null
          puzzle_completeness: number | null
          request_type: Database["public"]["Enums"]["quote_request_type"] | null
          status: Database["public"]["Enums"]["quote_case_status"]
          thread_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string | null
          created_by?: string | null
          facts_count?: number | null
          gaps_count?: number | null
          id?: string
          last_activity_at?: string | null
          last_email_seen_at?: string | null
          pricing_runs_count?: number | null
          priority?: string | null
          puzzle_completeness?: number | null
          request_type?:
            | Database["public"]["Enums"]["quote_request_type"]
            | null
          status?: Database["public"]["Enums"]["quote_case_status"]
          thread_id?: string | null
          updated_at?: string | null
        }
        Update: {
          assigned_to?: string | null
          created_at?: string | null
          created_by?: string | null
          facts_count?: number | null
          gaps_count?: number | null
          id?: string
          last_activity_at?: string | null
          last_email_seen_at?: string | null
          pricing_runs_count?: number | null
          priority?: string | null
          puzzle_completeness?: number | null
          request_type?:
            | Database["public"]["Enums"]["quote_request_type"]
            | null
          status?: Database["public"]["Enums"]["quote_case_status"]
          thread_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_cases_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: true
            referencedRelation: "email_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_commercial_revisions: {
        Row: {
          case_id: string
          context_hash: string
          created_at: string
          created_by: string
          draft: NonNullable<Json>
          id: string
          parent_id: string | null
          request: NonNullable<Json>
          revision: number
          source_hash: string
          source_version_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          context_hash: string
          created_at?: string
          created_by: string
          draft: NonNullable<Json>
          id: string
          parent_id?: string | null
          request: NonNullable<Json>
          revision: number
          source_hash: string
          source_version_id: string
        }
        Update: {
          case_id?: string
          context_hash?: string
          created_at?: string
          created_by?: string
          draft?: NonNullable<Json>
          id?: string
          parent_id?: string | null
          request?: NonNullable<Json>
          revision?: number
          source_hash?: string
          source_version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_commercial_revisions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_commercial_revisions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "quote_commercial_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_commercial_revisions_source_version_id_fkey"
            columns: ["source_version_id"]
            isOneToOne: false
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_customs_basis: {
        Row: {
          case_id: string
          context: NonNullable<Json>
          context_hash: string
          created_at: string
          created_by: string
          decision: NonNullable<Json>
          id: string
          parent_id: string | null
          revision: number
        }
        ComputedFields: never
        Insert: {
          case_id: string
          context: NonNullable<Json>
          context_hash: string
          created_at?: string
          created_by: string
          decision: NonNullable<Json>
          id: string
          parent_id?: string | null
          revision: number
        }
        Update: {
          case_id?: string
          context?: NonNullable<Json>
          context_hash?: string
          created_at?: string
          created_by?: string
          decision?: NonNullable<Json>
          id?: string
          parent_id?: string | null
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "quote_customs_basis_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_customs_basis_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "quote_customs_basis"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_email_fact_revisions: {
        Row: {
          actor_user_id: string | null
          batch_hash: string
          case_id: string
          command_key: string
          created_at: string
          fact_key: string
          id: string
          new_fact_id: string | null
          old_fact: Json | null
          reason: string
          request: NonNullable<Json>
          resolves_revision_id: string | null
          response: NonNullable<Json>
          source_evidence: NonNullable<Json>
          status: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          batch_hash: string
          case_id: string
          command_key: string
          created_at?: string
          fact_key: string
          id?: string
          new_fact_id?: string | null
          old_fact?: Json | null
          reason: string
          request: NonNullable<Json>
          resolves_revision_id?: string | null
          response: NonNullable<Json>
          source_evidence: NonNullable<Json>
          status: string
        }
        Update: {
          actor_user_id?: string | null
          batch_hash?: string
          case_id?: string
          command_key?: string
          created_at?: string
          fact_key?: string
          id?: string
          new_fact_id?: string | null
          old_fact?: Json | null
          reason?: string
          request?: NonNullable<Json>
          resolves_revision_id?: string | null
          response?: NonNullable<Json>
          source_evidence?: NonNullable<Json>
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_email_fact_revisions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_email_fact_revisions_new_fact_id_fkey"
            columns: ["new_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_email_fact_revisions_resolves_revision_id_fkey"
            columns: ["resolves_revision_id"]
            isOneToOne: false
            referencedRelation: "quote_email_fact_revisions"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_fact_promotions: {
        Row: {
          actor_user_id: string
          assumption_id: string
          assumption_status_before: string
          attested: boolean
          case_id: string
          created_at: string
          fact_category: string
          fact_key: string
          id: string
          idempotency_key: string
          promoted_fact_id: string
          promoted_value: NonNullable<Json>
          promotion_basis: string
          request_fingerprint: string
          scenario_id: string | null
          scenario_scope_hash: string | null
          superseded_fact_id: string | null
          value_type: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          assumption_id: string
          assumption_status_before: string
          attested: boolean
          case_id: string
          created_at?: string
          fact_category: string
          fact_key: string
          id?: string
          idempotency_key: string
          promoted_fact_id: string
          promoted_value: NonNullable<Json>
          promotion_basis: string
          request_fingerprint: string
          scenario_id?: string | null
          scenario_scope_hash?: string | null
          superseded_fact_id?: string | null
          value_type: string
        }
        Update: {
          actor_user_id?: string
          assumption_id?: string
          assumption_status_before?: string
          attested?: boolean
          case_id?: string
          created_at?: string
          fact_category?: string
          fact_key?: string
          id?: string
          idempotency_key?: string
          promoted_fact_id?: string
          promoted_value?: NonNullable<Json>
          promotion_basis?: string
          request_fingerprint?: string
          scenario_id?: string | null
          scenario_scope_hash?: string | null
          superseded_fact_id?: string | null
          value_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_fact_promotions_assumption_id_fkey"
            columns: ["assumption_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_assumptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_fact_promotions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_fact_promotions_promoted_fact_id_fkey"
            columns: ["promoted_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_fact_promotions_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_fact_promotions_superseded_fact_id_fkey"
            columns: ["superseded_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_facts: {
        Row: {
          case_id: string
          confidence: number | null
          created_at: string | null
          fact_category: string
          fact_key: string
          id: string
          is_current: boolean | null
          is_validated: boolean | null
          source_attachment_id: string | null
          source_email_id: string | null
          source_excerpt: string | null
          source_revision_id: string | null
          source_type: string
          supersedes_fact_id: string | null
          updated_at: string | null
          validated_at: string | null
          validated_by: string | null
          value_date: string | null
          value_json: Json | null
          value_number: number | null
          value_text: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence?: number | null
          created_at?: string | null
          fact_category: string
          fact_key: string
          id?: string
          is_current?: boolean | null
          is_validated?: boolean | null
          source_attachment_id?: string | null
          source_email_id?: string | null
          source_excerpt?: string | null
          source_revision_id?: string | null
          source_type: string
          supersedes_fact_id?: string | null
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
          value_date?: string | null
          value_json?: Json | null
          value_number?: number | null
          value_text?: string | null
        }
        Update: {
          case_id?: string
          confidence?: number | null
          created_at?: string | null
          fact_category?: string
          fact_key?: string
          id?: string
          is_current?: boolean | null
          is_validated?: boolean | null
          source_attachment_id?: string | null
          source_email_id?: string | null
          source_excerpt?: string | null
          source_revision_id?: string | null
          source_type?: string
          supersedes_fact_id?: string | null
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
          value_date?: string | null
          value_json?: Json | null
          value_number?: number | null
          value_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_facts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_facts_source_attachment_id_fkey"
            columns: ["source_attachment_id"]
            isOneToOne: false
            referencedRelation: "email_attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_facts_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_facts_source_revision_id_fkey"
            columns: ["source_revision_id"]
            isOneToOne: false
            referencedRelation: "quote_email_fact_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_facts_supersedes_fact_id_fkey"
            columns: ["supersedes_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_gaps: {
        Row: {
          case_id: string
          clarification_sent_at: string | null
          created_at: string | null
          gap_category: string
          gap_key: string
          id: string
          is_blocking: boolean | null
          priority: string | null
          question_en: string | null
          question_fr: string
          resolved_at: string | null
          resolved_by_fact_id: string | null
          status: string | null
          updated_at: string | null
          waived_by: string | null
          waived_reason: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          clarification_sent_at?: string | null
          created_at?: string | null
          gap_category: string
          gap_key: string
          id?: string
          is_blocking?: boolean | null
          priority?: string | null
          question_en?: string | null
          question_fr: string
          resolved_at?: string | null
          resolved_by_fact_id?: string | null
          status?: string | null
          updated_at?: string | null
          waived_by?: string | null
          waived_reason?: string | null
        }
        Update: {
          case_id?: string
          clarification_sent_at?: string | null
          created_at?: string | null
          gap_category?: string
          gap_key?: string
          id?: string
          is_blocking?: boolean | null
          priority?: string | null
          question_en?: string | null
          question_fr?: string
          resolved_at?: string | null
          resolved_by_fact_id?: string | null
          status?: string | null
          updated_at?: string | null
          waived_by?: string | null
          waived_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_gaps_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_gaps_resolved_by_fact_id_fkey"
            columns: ["resolved_by_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_lot_confirmations: {
        Row: {
          action: string
          case_id: string
          context_hash: string
          created_at: string
          decided_by: string
          decision_kind: string
          decision_version: number
          id: string
          idempotency_key: string
          line_fingerprint: string | null
          request_fingerprint: string
          scenario_id: string
          scope_hash: string
          source_reference: string
          terminal_mode: string | null
          unit_ref: string
        }
        ComputedFields: never
        Insert: {
          action: string
          case_id: string
          context_hash: string
          created_at?: string
          decided_by: string
          decision_kind: string
          decision_version: number
          id?: string
          idempotency_key: string
          line_fingerprint?: string | null
          request_fingerprint: string
          scenario_id: string
          scope_hash: string
          source_reference: string
          terminal_mode?: string | null
          unit_ref: string
        }
        Update: {
          action?: string
          case_id?: string
          context_hash?: string
          created_at?: string
          decided_by?: string
          decision_kind?: string
          decision_version?: number
          id?: string
          idempotency_key?: string
          line_fingerprint?: string | null
          request_fingerprint?: string
          scenario_id?: string
          scope_hash?: string
          source_reference?: string
          terminal_mode?: string | null
          unit_ref?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_lot_confirmations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_lot_confirmations_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_request_lines: {
        Row: {
          case_id: string
          confidence: number | null
          created_at: string | null
          extracted_facts_json: NonNullable<Json>
          id: string
          line_index: number
          line_label: string
          meta_json: NonNullable<Json>
          request_type_hint: string | null
          segment_text: string | null
          source_email_id: string | null
          source_excerpt: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence?: number | null
          created_at?: string | null
          extracted_facts_json?: NonNullable<Json>
          id?: string
          line_index: number
          line_label?: string
          meta_json?: NonNullable<Json>
          request_type_hint?: string | null
          segment_text?: string | null
          source_email_id?: string | null
          source_excerpt?: string | null
          updated_at?: string | null
        }
        Update: {
          case_id?: string
          confidence?: number | null
          created_at?: string | null
          extracted_facts_json?: NonNullable<Json>
          id?: string
          line_index?: number
          line_label?: string
          meta_json?: NonNullable<Json>
          request_type_hint?: string | null
          segment_text?: string | null
          source_email_id?: string | null
          source_excerpt?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_request_lines_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_request_lines_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_assumption_mutations: {
        Row: {
          actor_user_id: string
          assumption_id: string
          case_id: string
          created_at: string
          id: string
          idempotency_key: string
          operation: string
          request_fingerprint: string
          result_status: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          assumption_id: string
          case_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          operation: string
          request_fingerprint: string
          result_status: string
        }
        Update: {
          actor_user_id?: string
          assumption_id?: string
          case_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          operation?: string
          request_fingerprint?: string
          result_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_assumption_mutations_assumption_id_fkey"
            columns: ["assumption_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_assumptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_assumption_mutations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_assumptions: {
        Row: {
          assumed_fact_key: string | null
          assumed_value: Json | null
          assumed_value_type: string | null
          assumption_type: string
          basis: string | null
          case_id: string
          client_gap_request_id: string | null
          client_visible: boolean
          created_at: string
          created_by: string
          gap_key: string | null
          id: string
          metadata: NonNullable<Json>
          promoted_fact_id: string | null
          resolved_at: string | null
          resolved_by: string | null
          risk_level: string
          scope_key: string
          source_refs: NonNullable<Json>
          source_type: string
          statement: string
          status: string
          superseded_by_assumption_id: string | null
          supersedes_assumption_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assumed_fact_key?: string | null
          assumed_value?: Json | null
          assumed_value_type?: string | null
          assumption_type: string
          basis?: string | null
          case_id: string
          client_gap_request_id?: string | null
          client_visible?: boolean
          created_at?: string
          created_by: string
          gap_key?: string | null
          id?: string
          metadata?: NonNullable<Json>
          promoted_fact_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_level?: string
          scope_key?: string
          source_refs?: NonNullable<Json>
          source_type?: string
          statement: string
          status?: string
          superseded_by_assumption_id?: string | null
          supersedes_assumption_id?: string | null
          updated_at?: string
        }
        Update: {
          assumed_fact_key?: string | null
          assumed_value?: Json | null
          assumed_value_type?: string | null
          assumption_type?: string
          basis?: string | null
          case_id?: string
          client_gap_request_id?: string | null
          client_visible?: boolean
          created_at?: string
          created_by?: string
          gap_key?: string | null
          id?: string
          metadata?: NonNullable<Json>
          promoted_fact_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_level?: string
          scope_key?: string
          source_refs?: NonNullable<Json>
          source_type?: string
          statement?: string
          status?: string
          superseded_by_assumption_id?: string | null
          supersedes_assumption_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_assumptions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_assumptions_client_gap_request_id_fkey"
            columns: ["client_gap_request_id"]
            isOneToOne: false
            referencedRelation: "client_gap_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_assumptions_promoted_fact_id_fkey"
            columns: ["promoted_fact_id"]
            isOneToOne: false
            referencedRelation: "quote_facts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_assumptions_superseded_by_assumption_id_fkey"
            columns: ["superseded_by_assumption_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_assumptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_assumptions_supersedes_assumption_id_fkey"
            columns: ["supersedes_assumption_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_assumptions"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_links: {
        Row: {
          assumption_id: string | null
          case_id: string
          created_at: string
          created_by: string
          id: string
          open_point_key: string | null
          reserve_code: string | null
          scenario_id: string
        }
        ComputedFields: never
        Insert: {
          assumption_id?: string | null
          case_id: string
          created_at?: string
          created_by: string
          id?: string
          open_point_key?: string | null
          reserve_code?: string | null
          scenario_id: string
        }
        Update: {
          assumption_id?: string | null
          case_id?: string
          created_at?: string
          created_by?: string
          id?: string
          open_point_key?: string | null
          reserve_code?: string | null
          scenario_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_links_assumption_id_fkey"
            columns: ["assumption_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_assumptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_links_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_links_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_mutations: {
        Row: {
          actor_user_id: string
          case_id: string
          created_at: string
          id: string
          idempotency_key: string
          operation: string
          outcome: string
          request_fingerprint: string
          result_status: string
          scenario_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          case_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          operation: string
          outcome: string
          request_fingerprint: string
          result_status: string
          scenario_id: string
        }
        Update: {
          actor_user_id?: string
          case_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          operation?: string
          outcome?: string
          request_fingerprint?: string
          result_status?: string
          scenario_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_mutations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_mutations_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_output_mutations: {
        Row: {
          actor_user_id: string
          case_id: string
          created_at: string
          id: string
          idempotency_key: string
          quotation_version_id: string
          request_fingerprint: string
          scenario_id: string
          scenario_pricing_run_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          case_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          quotation_version_id: string
          request_fingerprint: string
          scenario_id: string
          scenario_pricing_run_id: string
        }
        Update: {
          actor_user_id?: string
          case_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          quotation_version_id?: string
          request_fingerprint?: string
          scenario_id?: string
          scenario_pricing_run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_output_mutations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_output_mutations_quotation_version_id_fkey"
            columns: ["quotation_version_id"]
            isOneToOne: true
            referencedRelation: "quotation_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_output_mutations_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_output_mutations_scenario_pricing_run_id_fkey"
            columns: ["scenario_pricing_run_id"]
            isOneToOne: true
            referencedRelation: "quote_scenario_pricing_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_pricing_mutations: {
        Row: {
          actor_user_id: string
          case_id: string
          created_at: string
          id: string
          idempotency_key: string
          outcome: string
          pricing_run_id: string
          request_fingerprint: string
          scenario_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          case_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          outcome: string
          pricing_run_id: string
          request_fingerprint: string
          scenario_id: string
        }
        Update: {
          actor_user_id?: string
          case_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          outcome?: string
          pricing_run_id?: string
          request_fingerprint?: string
          scenario_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_pricing_mutations_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_pricing_mutations_pricing_run_id_fkey"
            columns: ["pricing_run_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_pricing_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_pricing_mutations_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_pricing_runs: {
        Row: {
          assumptions_snapshot: NonNullable<Json>
          blockers: NonNullable<Json>
          case_id: string
          completed_at: string
          created_by: string
          currency: string
          duration_ms: number
          engine_request: Json | null
          engine_response: Json | null
          facts_snapshot: NonNullable<Json>
          firm_total_ht: number | null
          firm_total_ttc: number | null
          id: string
          indicative_total_ht: number | null
          indicative_total_ttc: number | null
          inputs_json: NonNullable<Json>
          overlay_json: NonNullable<Json>
          qualification: string
          request_fingerprint: string
          reservations: NonNullable<Json>
          run_seq: number
          scenario_id: string
          scenario_scope_hash: string
          scenario_snapshot: NonNullable<Json>
          started_at: string
          status: string
          superseded_by_run_id: string | null
          tariff_lines: NonNullable<Json>
          tariff_sources: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          assumptions_snapshot: NonNullable<Json>
          blockers?: NonNullable<Json>
          case_id: string
          completed_at?: string
          created_by: string
          currency?: string
          duration_ms?: number
          engine_request?: Json | null
          engine_response?: Json | null
          facts_snapshot: NonNullable<Json>
          firm_total_ht?: number | null
          firm_total_ttc?: number | null
          id?: string
          indicative_total_ht?: number | null
          indicative_total_ttc?: number | null
          inputs_json: NonNullable<Json>
          overlay_json: NonNullable<Json>
          qualification: string
          request_fingerprint: string
          reservations?: NonNullable<Json>
          run_seq: number
          scenario_id: string
          scenario_scope_hash: string
          scenario_snapshot: NonNullable<Json>
          started_at?: string
          status: string
          superseded_by_run_id?: string | null
          tariff_lines?: NonNullable<Json>
          tariff_sources?: NonNullable<Json>
        }
        Update: {
          assumptions_snapshot?: NonNullable<Json>
          blockers?: NonNullable<Json>
          case_id?: string
          completed_at?: string
          created_by?: string
          currency?: string
          duration_ms?: number
          engine_request?: Json | null
          engine_response?: Json | null
          facts_snapshot?: NonNullable<Json>
          firm_total_ht?: number | null
          firm_total_ttc?: number | null
          id?: string
          indicative_total_ht?: number | null
          indicative_total_ttc?: number | null
          inputs_json?: NonNullable<Json>
          overlay_json?: NonNullable<Json>
          qualification?: string
          request_fingerprint?: string
          reservations?: NonNullable<Json>
          run_seq?: number
          scenario_id?: string
          scenario_scope_hash?: string
          scenario_snapshot?: NonNullable<Json>
          started_at?: string
          status?: string
          superseded_by_run_id?: string | null
          tariff_lines?: NonNullable<Json>
          tariff_sources?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_pricing_runs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_pricing_runs_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_pricing_superseded_by_fkey"
            columns: ["superseded_by_run_id"]
            isOneToOne: false
            referencedRelation: "quote_scenario_pricing_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenario_selections: {
        Row: {
          case_id: string
          id: string
          release_reason: string | null
          released_at: string | null
          released_by: string | null
          scenario_id: string
          selected_at: string
          selected_by: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          id?: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          scenario_id: string
          selected_at?: string
          selected_by: string
        }
        Update: {
          case_id?: string
          id?: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          scenario_id?: string
          selected_at?: string
          selected_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenario_selections_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenario_selections_scenario_id_fkey"
            columns: ["scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_scenarios: {
        Row: {
          blocked_reason: string | null
          case_id: string
          created_at: string
          created_by: string
          id: string
          open_points: NonNullable<Json>
          resolved_at: string | null
          resolved_by: string | null
          revision_no: number
          revision_reason: string | null
          root_scenario_id: string
          scope_hash: string
          scope_snapshot: NonNullable<Json>
          status: string
          superseded_by_scenario_id: string | null
          supersedes_scenario_id: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_reason?: string | null
          case_id: string
          created_at?: string
          created_by: string
          id?: string
          open_points: NonNullable<Json>
          resolved_at?: string | null
          resolved_by?: string | null
          revision_no: number
          revision_reason?: string | null
          root_scenario_id: string
          scope_hash: string
          scope_snapshot: NonNullable<Json>
          status?: string
          superseded_by_scenario_id?: string | null
          supersedes_scenario_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          blocked_reason?: string | null
          case_id?: string
          created_at?: string
          created_by?: string
          id?: string
          open_points?: NonNullable<Json>
          resolved_at?: string | null
          resolved_by?: string | null
          revision_no?: number
          revision_reason?: string | null
          root_scenario_id?: string
          scope_hash?: string
          scope_snapshot?: NonNullable<Json>
          status?: string
          superseded_by_scenario_id?: string | null
          supersedes_scenario_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_scenarios_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenarios_root_scenario_id_fkey"
            columns: ["root_scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenarios_superseded_by_scenario_id_fkey"
            columns: ["superseded_by_scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_scenarios_supersedes_scenario_id_fkey"
            columns: ["supersedes_scenario_id"]
            isOneToOne: false
            referencedRelation: "quote_scenarios"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_service_pricing: {
        Row: {
          case_id: string
          confidence: number
          created_at: string | null
          currency: string
          explanation: string | null
          id: string
          quantity_used: number | null
          rate_card_id: string | null
          service_key: string
          service_line_id: string
          source: string
          suggested_rate: number | null
          unit_used: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence?: number
          created_at?: string | null
          currency?: string
          explanation?: string | null
          id?: string
          quantity_used?: number | null
          rate_card_id?: string | null
          service_key: string
          service_line_id: string
          source: string
          suggested_rate?: number | null
          unit_used?: string | null
        }
        Update: {
          case_id?: string
          confidence?: number
          created_at?: string | null
          currency?: string
          explanation?: string | null
          id?: string
          quantity_used?: number | null
          rate_card_id?: string | null
          service_key?: string
          service_line_id?: string
          source?: string
          suggested_rate?: number | null
          unit_used?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_service_pricing_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "quote_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_service_pricing_rate_card_id_fkey"
            columns: ["rate_card_id"]
            isOneToOne: false
            referencedRelation: "pricing_rate_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_buckets: {
        Row: {
          function_name: string
          id: string
          request_count: number | null
          user_id: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          function_name: string
          id?: string
          request_count?: number | null
          user_id: string
          window_start: string
        }
        Update: {
          function_name?: string
          id?: string
          request_count?: number | null
          user_id?: string
          window_start?: string
        }
        Relationships: []
      }
      runtime_events: {
        Row: {
          correlation_id: string | null
          duration_ms: number | null
          error_code: string | null
          function_name: string
          http_status: number | null
          id: string
          meta: Json | null
          op: string | null
          status: string | null
          ts: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          correlation_id?: string | null
          duration_ms?: number | null
          error_code?: string | null
          function_name: string
          http_status?: number | null
          id?: string
          meta?: Json | null
          op?: string | null
          status?: string | null
          ts?: string | null
          user_id?: string | null
        }
        Update: {
          correlation_id?: string | null
          duration_ms?: number | null
          error_code?: string | null
          function_name?: string
          http_status?: number | null
          id?: string
          meta?: Json | null
          op?: string | null
          status?: string | null
          ts?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      security_alerts: {
        Row: {
          affected_zones: string[] | null
          alert_level: string
          alert_type: string | null
          country: string
          created_at: string | null
          description: string | null
          effective_from: string
          effective_until: string | null
          id: string
          is_active: boolean | null
          recommended_action: string | null
          source_url: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          affected_zones?: string[] | null
          alert_level: string
          alert_type?: string | null
          country: string
          created_at?: string | null
          description?: string | null
          effective_from: string
          effective_until?: string | null
          id?: string
          is_active?: boolean | null
          recommended_action?: string | null
          source_url?: string | null
          title: string
        }
        Update: {
          affected_zones?: string[] | null
          alert_level?: string
          alert_type?: string | null
          country?: string
          created_at?: string | null
          description?: string | null
          effective_from?: string
          effective_until?: string | null
          id?: string
          is_active?: boolean | null
          recommended_action?: string | null
          source_url?: string | null
          title?: string
        }
        Relationships: []
      }
      service_quantity_rules: {
        Row: {
          created_at: string | null
          default_unit: string
          id: string
          notes: string | null
          quantity_basis: string
          requires_fact_key: string | null
          service_key: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          default_unit: string
          id?: string
          notes?: string | null
          quantity_basis: string
          requires_fact_key?: string | null
          service_key: string
        }
        Update: {
          created_at?: string | null
          default_unit?: string
          id?: string
          notes?: string | null
          quantity_basis?: string
          requires_fact_key?: string | null
          service_key?: string
        }
        Relationships: []
      }
      sodatra_fee_rules: {
        Row: {
          base_amount: number
          calculation_method: string
          complexity_factors: Json | null
          created_at: string | null
          currency: string
          effective_date: string
          expiry_date: string | null
          fee_code: string
          id: string
          is_active: boolean | null
          max_amount: number | null
          min_amount: number | null
          notes: string | null
          rate_percent: number | null
          source_document: string | null
          transport_mode: string
          value_factor: number | null
        }
        ComputedFields: never
        Insert: {
          base_amount?: number
          calculation_method: string
          complexity_factors?: Json | null
          created_at?: string | null
          currency?: string
          effective_date?: string
          expiry_date?: string | null
          fee_code: string
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          notes?: string | null
          rate_percent?: number | null
          source_document?: string | null
          transport_mode?: string
          value_factor?: number | null
        }
        Update: {
          base_amount?: number
          calculation_method?: string
          complexity_factors?: Json | null
          created_at?: string | null
          currency?: string
          effective_date?: string
          expiry_date?: string | null
          fee_code?: string
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          notes?: string | null
          rate_percent?: number | null
          source_document?: string | null
          transport_mode?: string
          value_factor?: number | null
        }
        Relationships: []
      }
      surveillance_sources: {
        Row: {
          category: string
          created_at: string
          id: string
          is_active: boolean | null
          last_scraped_at: string | null
          name: string
          scrape_frequency: string | null
          selectors: Json | null
          url: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          id?: string
          is_active?: boolean | null
          last_scraped_at?: string | null
          name: string
          scrape_frequency?: string | null
          selectors?: Json | null
          url: string
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          is_active?: boolean | null
          last_scraped_at?: string | null
          name?: string
          scrape_frequency?: string | null
          selectors?: Json | null
          url?: string
        }
        Relationships: []
      }
      tariff_category_rules: {
        Row: {
          carrier: string | null
          category_code: string
          category_name: string
          created_at: string | null
          id: string
          is_active: boolean | null
          match_patterns: string[]
          notes: string | null
          priority: number
          source_document: string
        }
        ComputedFields: never
        Insert: {
          carrier?: string | null
          category_code: string
          category_name: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          match_patterns?: string[]
          notes?: string | null
          priority?: number
          source_document: string
        }
        Update: {
          carrier?: string | null
          category_code?: string
          category_name?: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          match_patterns?: string[]
          notes?: string | null
          priority?: number
          source_document?: string
        }
        Relationships: []
      }
      tariff_documents: {
        Row: {
          created_at: string | null
          document_type: string
          effective_date: string | null
          expiry_date: string | null
          filename: string
          id: string
          is_current: boolean | null
          notes: string | null
          provider: string
          storage_path: string | null
          version: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          document_type: string
          effective_date?: string | null
          expiry_date?: string | null
          filename: string
          id?: string
          is_current?: boolean | null
          notes?: string | null
          provider: string
          storage_path?: string | null
          version?: string | null
        }
        Update: {
          created_at?: string | null
          document_type?: string
          effective_date?: string | null
          expiry_date?: string | null
          filename?: string
          id?: string
          is_current?: boolean | null
          notes?: string | null
          provider?: string
          storage_path?: string | null
          version?: string | null
        }
        Relationships: []
      }
      tariff_resolution_log: {
        Row: {
          gold_document: string | null
          id: string
          justification: string
          resolution_type: string
          resolved_at: string | null
          resolved_by: string | null
          tariff_id: string
          tariff_table: string
        }
        ComputedFields: never
        Insert: {
          gold_document?: string | null
          id?: string
          justification: string
          resolution_type: string
          resolved_at?: string | null
          resolved_by?: string | null
          tariff_id: string
          tariff_table: string
        }
        Update: {
          gold_document?: string | null
          id?: string
          justification?: string
          resolution_type?: string
          resolved_at?: string | null
          resolved_by?: string | null
          tariff_id?: string
          tariff_table?: string
        }
        Relationships: []
      }
      tax_rates: {
        Row: {
          applies_to: string | null
          base_calculation: string
          code: string
          created_at: string | null
          effective_date: string
          exemptions: string | null
          id: string
          is_active: boolean | null
          name: string
          rate: number
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          applies_to?: string | null
          base_calculation: string
          code: string
          created_at?: string | null
          effective_date?: string
          exemptions?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          rate: number
          updated_at?: string | null
        }
        Update: {
          applies_to?: string | null
          base_calculation?: string
          code?: string
          created_at?: string | null
          effective_date?: string
          exemptions?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          rate?: number
          updated_at?: string | null
        }
        Relationships: []
      }
      tender_contingents: {
        Row: {
          cargo_cbm: number | null
          cargo_readiness: string | null
          cargo_teus: number | null
          cargo_tonnes: number | null
          cargo_vehicles: number | null
          contingent_name: string
          created_at: string | null
          deadline_ddd: string | null
          destination_port: string | null
          destination_site: string | null
          id: string
          loading_date_pol: string | null
          margin_percent: number | null
          notes: string | null
          origin_location: string | null
          rfps_number: string | null
          segment_costs: Json | null
          selling_price: number | null
          status: string | null
          tender_id: string | null
          total_cost_estimate: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_cbm?: number | null
          cargo_readiness?: string | null
          cargo_teus?: number | null
          cargo_tonnes?: number | null
          cargo_vehicles?: number | null
          contingent_name: string
          created_at?: string | null
          deadline_ddd?: string | null
          destination_port?: string | null
          destination_site?: string | null
          id?: string
          loading_date_pol?: string | null
          margin_percent?: number | null
          notes?: string | null
          origin_location?: string | null
          rfps_number?: string | null
          segment_costs?: Json | null
          selling_price?: number | null
          status?: string | null
          tender_id?: string | null
          total_cost_estimate?: number | null
          updated_at?: string | null
        }
        Update: {
          cargo_cbm?: number | null
          cargo_readiness?: string | null
          cargo_teus?: number | null
          cargo_tonnes?: number | null
          cargo_vehicles?: number | null
          contingent_name?: string
          created_at?: string | null
          deadline_ddd?: string | null
          destination_port?: string | null
          destination_site?: string | null
          id?: string
          loading_date_pol?: string | null
          margin_percent?: number | null
          notes?: string | null
          origin_location?: string | null
          rfps_number?: string | null
          segment_costs?: Json | null
          selling_price?: number | null
          status?: string | null
          tender_id?: string | null
          total_cost_estimate?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tender_contingents_tender_id_fkey"
            columns: ["tender_id"]
            isOneToOne: false
            referencedRelation: "tender_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      tender_projects: {
        Row: {
          cargo_summary: Json | null
          client: string | null
          created_at: string | null
          deadline: string | null
          id: string
          notes: string | null
          origin_country: string | null
          reference: string
          source_attachment_id: string | null
          source_email_id: string | null
          status: string | null
          tender_type: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_summary?: Json | null
          client?: string | null
          created_at?: string | null
          deadline?: string | null
          id?: string
          notes?: string | null
          origin_country?: string | null
          reference: string
          source_attachment_id?: string | null
          source_email_id?: string | null
          status?: string | null
          tender_type?: string | null
          updated_at?: string | null
        }
        Update: {
          cargo_summary?: Json | null
          client?: string | null
          created_at?: string | null
          deadline?: string | null
          id?: string
          notes?: string | null
          origin_country?: string | null
          reference?: string
          source_attachment_id?: string | null
          source_email_id?: string | null
          status?: string | null
          tender_type?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tender_projects_source_attachment_id_fkey"
            columns: ["source_attachment_id"]
            isOneToOne: false
            referencedRelation: "email_attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tender_projects_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
        ]
      }
      tender_segments: {
        Row: {
          additional_charges: Json | null
          created_at: string | null
          currency: string | null
          destination_location: string
          exclusions: string[] | null
          id: string
          inclusions: string[] | null
          notes: string | null
          origin_location: string
          partner_company: string | null
          partner_email: string | null
          rate_per_unit: number | null
          rate_unit: string | null
          segment_order: number
          segment_type: string
          source_email_id: string | null
          source_learned_knowledge_id: string | null
          status: string | null
          tender_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          additional_charges?: Json | null
          created_at?: string | null
          currency?: string | null
          destination_location: string
          exclusions?: string[] | null
          id?: string
          inclusions?: string[] | null
          notes?: string | null
          origin_location: string
          partner_company?: string | null
          partner_email?: string | null
          rate_per_unit?: number | null
          rate_unit?: string | null
          segment_order?: number
          segment_type: string
          source_email_id?: string | null
          source_learned_knowledge_id?: string | null
          status?: string | null
          tender_id?: string | null
          updated_at?: string | null
        }
        Update: {
          additional_charges?: Json | null
          created_at?: string | null
          currency?: string | null
          destination_location?: string
          exclusions?: string[] | null
          id?: string
          inclusions?: string[] | null
          notes?: string | null
          origin_location?: string
          partner_company?: string | null
          partner_email?: string | null
          rate_per_unit?: number | null
          rate_unit?: string | null
          segment_order?: number
          segment_type?: string
          source_email_id?: string | null
          source_learned_knowledge_id?: string | null
          status?: string | null
          tender_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tender_segments_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "emails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tender_segments_source_learned_knowledge_id_fkey"
            columns: ["source_learned_knowledge_id"]
            isOneToOne: false
            referencedRelation: "learned_knowledge"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tender_segments_tender_id_fkey"
            columns: ["tender_id"]
            isOneToOne: false
            referencedRelation: "tender_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      terminal_designation_aliases: {
        Row: {
          bl_term: string
          created_at: string | null
          id: string
          is_validated: boolean
          normalized_term: string
          notes: string | null
          source_reference: string | null
          source_type: string
          terminal_designation_id: string
          updated_at: string | null
          validated_at: string | null
          validated_by: string | null
        }
        ComputedFields: never
        Insert: {
          bl_term: string
          created_at?: string | null
          id?: string
          is_validated?: boolean
          normalized_term: string
          notes?: string | null
          source_reference?: string | null
          source_type?: string
          terminal_designation_id: string
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Update: {
          bl_term?: string
          created_at?: string | null
          id?: string
          is_validated?: boolean
          normalized_term?: string
          notes?: string | null
          source_reference?: string | null
          source_type?: string
          terminal_designation_id?: string
          updated_at?: string | null
          validated_at?: string | null
          validated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "terminal_designation_aliases_terminal_designation_id_fkey"
            columns: ["terminal_designation_id"]
            isOneToOne: false
            referencedRelation: "terminal_designations"
            referencedColumns: ["id"]
          },
        ]
      }
      terminal_designation_suggestions: {
        Row: {
          alias_created: boolean
          confidence_score: number | null
          created_alias_id: string | null
          created_at: string | null
          id: string
          normalized_source_text: string
          reasoning: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_text: string
          source_type: string
          suggested_label: string | null
          suggestion_rank: number
          suggestion_status: string
          terminal_designation_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          alias_created?: boolean
          confidence_score?: number | null
          created_alias_id?: string | null
          created_at?: string | null
          id?: string
          normalized_source_text: string
          reasoning?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_text: string
          source_type?: string
          suggested_label?: string | null
          suggestion_rank?: number
          suggestion_status?: string
          terminal_designation_id?: string | null
          updated_at?: string | null
        }
        Update: {
          alias_created?: boolean
          confidence_score?: number | null
          created_alias_id?: string | null
          created_at?: string | null
          id?: string
          normalized_source_text?: string
          reasoning?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_text?: string
          source_type?: string
          suggested_label?: string | null
          suggestion_rank?: number
          suggestion_status?: string
          terminal_designation_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "terminal_designation_suggestions_created_alias_id_fkey"
            columns: ["created_alias_id"]
            isOneToOne: false
            referencedRelation: "terminal_designation_aliases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "terminal_designation_suggestions_terminal_designation_id_fkey"
            columns: ["terminal_designation_id"]
            isOneToOne: false
            referencedRelation: "terminal_designations"
            referencedColumns: ["id"]
          },
        ]
      }
      terminal_designations: {
        Row: {
          created_at: string | null
          designation_label: string
          effective_date: string | null
          evidence_level: string
          handling_code: string | null
          id: string
          notes: string | null
          source_document: string | null
          storage_code_p1: string | null
          storage_code_p2: string | null
          storage_code_p3: string | null
          tariff_position: number
          terminal_provider: string
          unit_basis: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          designation_label: string
          effective_date?: string | null
          evidence_level?: string
          handling_code?: string | null
          id?: string
          notes?: string | null
          source_document?: string | null
          storage_code_p1?: string | null
          storage_code_p2?: string | null
          storage_code_p3?: string | null
          tariff_position: number
          terminal_provider?: string
          unit_basis?: string
        }
        Update: {
          created_at?: string | null
          designation_label?: string
          effective_date?: string | null
          evidence_level?: string
          handling_code?: string | null
          id?: string
          notes?: string | null
          source_document?: string | null
          storage_code_p1?: string | null
          storage_code_p2?: string | null
          storage_code_p3?: string | null
          tariff_position?: number
          terminal_provider?: string
          unit_basis?: string
        }
        Relationships: []
      }
      terminal_tariff_codes: {
        Row: {
          amount_per_unit: number
          code: string
          created_at: string | null
          currency: string
          effective_date: string | null
          evidence_level: string
          id: string
          notes: string | null
          period: string | null
          source_document: string | null
          tariff_type: string
          terminal_provider: string
          unit_basis: string
        }
        ComputedFields: never
        Insert: {
          amount_per_unit: number
          code: string
          created_at?: string | null
          currency?: string
          effective_date?: string | null
          evidence_level?: string
          id?: string
          notes?: string | null
          period?: string | null
          source_document?: string | null
          tariff_type: string
          terminal_provider?: string
          unit_basis?: string
        }
        Update: {
          amount_per_unit?: number
          code?: string
          created_at?: string | null
          currency?: string
          effective_date?: string | null
          evidence_level?: string
          id?: string
          notes?: string | null
          period?: string | null
          source_document?: string | null
          tariff_type?: string
          terminal_provider?: string
          unit_basis?: string
        }
        Relationships: []
      }
      trailer_types: {
        Row: {
          axle_count_max: number | null
          axle_count_min: number | null
          category: string
          container_compatible: string[] | null
          created_at: string | null
          deck_height_m: number | null
          gooseneck_type: string | null
          id: string
          internal_height_m: number | null
          is_available_senegal: boolean | null
          length_extended_m: number | null
          length_m: number | null
          payload_max_t: number | null
          payload_min_t: number | null
          requires_escort_if_width_gt_m: number | null
          requires_permit_if_weight_gt_t: number | null
          subtype: string | null
          trailer_id: string
          type_name: string
          usage_description: string | null
          volume_m3: number | null
          width_m: number | null
        }
        ComputedFields: never
        Insert: {
          axle_count_max?: number | null
          axle_count_min?: number | null
          category: string
          container_compatible?: string[] | null
          created_at?: string | null
          deck_height_m?: number | null
          gooseneck_type?: string | null
          id?: string
          internal_height_m?: number | null
          is_available_senegal?: boolean | null
          length_extended_m?: number | null
          length_m?: number | null
          payload_max_t?: number | null
          payload_min_t?: number | null
          requires_escort_if_width_gt_m?: number | null
          requires_permit_if_weight_gt_t?: number | null
          subtype?: string | null
          trailer_id: string
          type_name: string
          usage_description?: string | null
          volume_m3?: number | null
          width_m?: number | null
        }
        Update: {
          axle_count_max?: number | null
          axle_count_min?: number | null
          category?: string
          container_compatible?: string[] | null
          created_at?: string | null
          deck_height_m?: number | null
          gooseneck_type?: string | null
          id?: string
          internal_height_m?: number | null
          is_available_senegal?: boolean | null
          length_extended_m?: number | null
          length_m?: number | null
          payload_max_t?: number | null
          payload_min_t?: number | null
          requires_escort_if_width_gt_m?: number | null
          requires_permit_if_weight_gt_t?: number | null
          subtype?: string | null
          trailer_id?: string
          type_name?: string
          usage_description?: string | null
          volume_m3?: number | null
          width_m?: number | null
        }
        Relationships: []
      }
      transport_rate_formula: {
        Row: {
          base_rate_per_km: number
          container_type: string
          corridor: string
          created_at: string | null
          effective_date: string
          expiry_date: string | null
          fixed_costs: number | null
          fuel_reference_price: number | null
          id: string
          includes_return: boolean | null
          is_active: boolean | null
          notes: string | null
          source: string | null
        }
        ComputedFields: never
        Insert: {
          base_rate_per_km: number
          container_type: string
          corridor: string
          created_at?: string | null
          effective_date: string
          expiry_date?: string | null
          fixed_costs?: number | null
          fuel_reference_price?: number | null
          id?: string
          includes_return?: boolean | null
          is_active?: boolean | null
          notes?: string | null
          source?: string | null
        }
        Update: {
          base_rate_per_km?: number
          container_type?: string
          corridor?: string
          created_at?: string | null
          effective_date?: string
          expiry_date?: string | null
          fixed_costs?: number | null
          fuel_reference_price?: number | null
          id?: string
          includes_return?: boolean | null
          is_active?: boolean | null
          notes?: string | null
          source?: string | null
        }
        Relationships: []
      }
      transport_regulations: {
        Row: {
          action_if_exceeded: string | null
          category: string
          created_at: string | null
          id: string
          is_active: boolean | null
          max_value: number
          min_value: number | null
          notes: string | null
          oog_trigger: number | null
          parameter: string
          regulation_id: string
          source_reference: string | null
          unit: string
          vehicle_type: string | null
          zone: string
        }
        ComputedFields: never
        Insert: {
          action_if_exceeded?: string | null
          category: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          max_value: number
          min_value?: number | null
          notes?: string | null
          oog_trigger?: number | null
          parameter: string
          regulation_id: string
          source_reference?: string | null
          unit: string
          vehicle_type?: string | null
          zone?: string
        }
        Update: {
          action_if_exceeded?: string | null
          category?: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          max_value?: number
          min_value?: number | null
          notes?: string | null
          oog_trigger?: number | null
          parameter?: string
          regulation_id?: string
          source_reference?: string | null
          unit?: string
          vehicle_type?: string | null
          zone?: string
        }
        Relationships: []
      }
      unit_conversions: {
        Row: {
          conversion_type: string
          created_at: string | null
          effective_date: string | null
          factor: number
          id: string
          key: string
          notes: string | null
          source_document: string | null
        }
        ComputedFields: never
        Insert: {
          conversion_type: string
          created_at?: string | null
          effective_date?: string | null
          factor: number
          id?: string
          key: string
          notes?: string | null
          source_document?: string | null
        }
        Update: {
          conversion_type?: string
          created_at?: string | null
          effective_date?: string | null
          factor?: number
          id?: string
          key?: string
          notes?: string | null
          source_document?: string | null
        }
        Relationships: []
      }
      vehicle_brands: {
        Row: {
          brand_name: string
          countries_present: string[] | null
          created_at: string | null
          id: string
          notes: string | null
          origin_country: string | null
          parts_availability: string | null
          popular_models: string[] | null
          price_category: string | null
          sav_availability: string | null
        }
        ComputedFields: never
        Insert: {
          brand_name: string
          countries_present?: string[] | null
          created_at?: string | null
          id?: string
          notes?: string | null
          origin_country?: string | null
          parts_availability?: string | null
          popular_models?: string[] | null
          price_category?: string | null
          sav_availability?: string | null
        }
        Update: {
          brand_name?: string
          countries_present?: string[] | null
          created_at?: string | null
          id?: string
          notes?: string | null
          origin_country?: string | null
          parts_availability?: string | null
          popular_models?: string[] | null
          price_category?: string | null
          sav_availability?: string | null
        }
        Relationships: []
      }
      vehicle_types: {
        Row: {
          axle_count: number
          category: string
          config: string
          created_at: string | null
          driven_wheels: number | null
          id: string
          is_available_senegal: boolean | null
          notes: string | null
          payload_t: number | null
          power_hp_max: number | null
          power_hp_min: number | null
          ptac_max_t: number | null
          ptac_min_t: number | null
          ptra_max_t: number | null
          ptra_min_t: number | null
          saddle_load_t: number | null
          terrain_type: string | null
          usage_primary: string | null
          vehicle_id: string
          wheel_count: number | null
        }
        ComputedFields: never
        Insert: {
          axle_count: number
          category: string
          config: string
          created_at?: string | null
          driven_wheels?: number | null
          id?: string
          is_available_senegal?: boolean | null
          notes?: string | null
          payload_t?: number | null
          power_hp_max?: number | null
          power_hp_min?: number | null
          ptac_max_t?: number | null
          ptac_min_t?: number | null
          ptra_max_t?: number | null
          ptra_min_t?: number | null
          saddle_load_t?: number | null
          terrain_type?: string | null
          usage_primary?: string | null
          vehicle_id: string
          wheel_count?: number | null
        }
        Update: {
          axle_count?: number
          category?: string
          config?: string
          created_at?: string | null
          driven_wheels?: number | null
          id?: string
          is_available_senegal?: boolean | null
          notes?: string | null
          payload_t?: number | null
          power_hp_max?: number | null
          power_hp_min?: number | null
          ptac_max_t?: number | null
          ptac_min_t?: number | null
          ptra_max_t?: number | null
          ptra_min_t?: number | null
          saddle_load_t?: number | null
          terrain_type?: string | null
          usage_primary?: string | null
          vehicle_id?: string
          wheel_count?: number | null
        }
        Relationships: []
      }
      warehouse_franchise: {
        Row: {
          cargo_type: string
          container_type: string | null
          created_at: string | null
          effective_date: string
          expiry_date: string | null
          free_days: number
          id: string
          is_active: boolean | null
          notes: string | null
          provider: string
          rate_per_day: number
          rate_unit: string
          source_document: string | null
          storage_zone: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cargo_type: string
          container_type?: string | null
          created_at?: string | null
          effective_date?: string
          expiry_date?: string | null
          free_days?: number
          id?: string
          is_active?: boolean | null
          notes?: string | null
          provider?: string
          rate_per_day: number
          rate_unit?: string
          source_document?: string | null
          storage_zone?: string | null
          updated_at?: string | null
        }
        Update: {
          cargo_type?: string
          container_type?: string | null
          created_at?: string | null
          effective_date?: string
          expiry_date?: string | null
          free_days?: number
          id?: string
          is_active?: boolean | null
          notes?: string | null
          provider?: string
          rate_per_day?: number
          rate_unit?: string
          source_document?: string | null
          storage_zone?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      historical_quotation_profiles: {
        Row: {
          cargo_description: string | null
          carrier: string | null
          container_count: number | null
          container_types: string[] | null
          created_at: string | null
          destination_country: string | null
          final_destination: string | null
          hs_code: string | null
          incoterm: string | null
          origin_country: string | null
          quotation_id: string | null
          total_weight_kg: number | null
          transport_mode: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_quotation_documents_safe: {
        Row: {
          created_at: string | null
          document_type: string | null
          file_size: number | null
          id: string | null
          quotation_id: string | null
          root_quotation_id: string | null
          status: string | null
          version: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          document_type?: string | null
          file_size?: number | null
          id?: string | null
          quotation_id?: string | null
          root_quotation_id?: string | null
          status?: string | null
          version?: number | null
        }
        Update: {
          created_at?: string | null
          document_type?: string | null
          file_size?: number | null
          id?: string | null
          quotation_id?: string | null
          root_quotation_id?: string | null
          status?: string | null
          version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "quotation_documents_quotation_id_fkey"
            columns: ["quotation_id"]
            isOneToOne: false
            referencedRelation: "quotation_history"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _air_cross_trade_actor: {
        Args: { p_actor: string; p_case: string; p_write: boolean }
        Returns: undefined
      }
      _air_cross_trade_assert_legacy_scenario: {
        Args: { p_case: string }
        Returns: undefined
      }
      _air_cross_trade_bound: {
        Args: { p_end: boolean; p_text: string }
        Returns: string
      }
      _air_cross_trade_context: { Args: { p_case: string }; Returns: Json }
      _air_cross_trade_lock: {
        Args: { p_actor: string; p_case: string; p_request: Json }
        Returns: undefined
      }
      _air_cross_trade_lock_sources: {
        Args: { p_case: string; p_request: Json }
        Returns: undefined
      }
      _air_cross_trade_requirements: { Args: { p_case: string }; Returns: Json }
      _air_cross_trade_sources: {
        Args: { p_case: string; p_request: Json }
        Returns: Json
      }
      adopt_operator_quotation_basis: {
        Args: {
          p_actor_user_id: string
          p_case_id: string
          p_expected_scope_hash: string
          p_idempotency_key: string
          p_scenario_id: string
          p_scenario_pricing_run_id: string
        }
        Returns: Json
      }
      air_cross_trade_commit_pricing: {
        Args: {
          p_actor: string
          p_case: string
          p_context: string
          p_id: string
          p_plan: string
          p_pricing: Json
          p_sources: string
        }
        Returns: Json
      }
      air_cross_trade_operation: {
        Args: { p_actor: string; p_case: string; p_id: string }
        Returns: Json
      }
      air_cross_trade_read: {
        Args: {
          p_actor: string
          p_case: string
          p_query?: string
          p_request?: Json
        }
        Returns: Json
      }
      air_cross_trade_requirements_read: {
        Args: { p_actor: string; p_case: string }
        Returns: Json
      }
      air_cross_trade_store_plan: {
        Args: {
          p_actor: string
          p_case: string
          p_context: string
          p_id: string
          p_parent: string
          p_plan: Json
          p_request: Json
          p_sources: string
        }
        Returns: Json
      }
      air_handling_context_hash: {
        Args: { p_case_id: string }
        Returns: string
      }
      air_handling_finish: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_result: Json
          p_run_id: string
          p_selection_id: string
        }
        Returns: undefined
      }
      air_handling_publish: {
        Args: {
          p_effective_from: string
          p_effective_to: string
          p_id: string
          p_parent_id: string
          p_rates: Json
          p_source_reference: string
        }
        Returns: string
      }
      air_handling_read: { Args: { p_case_id?: string }; Returns: Json }
      air_handling_read_legacy: { Args: { p_case_id?: string }; Returns: Json }
      air_handling_select: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_expected_id: string
          p_id: string
          p_profile_id: string
          p_source_reference: string
          p_warehouse_bracket_confirmed: boolean
        }
        Returns: string
      }
      air_tariff_assert_result: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_inputs: Json
          p_lines: Json
          p_selection_id: string
        }
        Returns: undefined
      }
      air_tariff_basis_valid: { Args: { p: Json }; Returns: boolean }
      air_tariff_finish: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_result: Json
          p_run_id: string
          p_selection_id: string
        }
        Returns: undefined
      }
      air_tariff_payload_valid: { Args: { p: Json }; Returns: boolean }
      air_tariff_publish: {
        Args: {
          p_effective_from: string
          p_effective_to: string
          p_id: string
          p_parent_id: string
          p_payload: Json
          p_source_reference: string
        }
        Returns: string
      }
      air_tariff_read: { Args: { p_case_id?: string }; Returns: Json }
      air_tariff_select: {
        Args: {
          p_basis: Json
          p_case_id: string
          p_catalogue_id: string
          p_context_hash: string
          p_expected_id: string
          p_id: string
          p_source_reference: string
        }
        Returns: string
      }
      apply_case_email_fact_revisions: {
        Args: {
          p_actor: string
          p_case: string
          p_command: string
          p_groups: Json
          p_manifest: Json
        }
        Returns: Json
      }
      assert_case_document_analysis_complete: {
        Args: { p_case: string }
        Returns: undefined
      }
      assert_case_source_revisions_resolved: {
        Args: { p_case: string }
        Returns: undefined
      }
      assert_pad_weight_head: {
        Args: {
          p_case_id: string
          p_require_valid?: boolean
          p_weight_head_id: string
        }
        Returns: undefined
      }
      assert_quotation_run_facts_current: {
        Args: { p_case: string; p_run: string }
        Returns: undefined
      }
      assert_scenario_quotation_version_current: {
        Args: { p_version_id: string }
        Returns: Json
      }
      begin_generation_email_lease: {
        Args: {
          p_actor: string
          p_email: string
          p_fence: string
          p_lease: string
        }
        Returns: Json
      }
      case_document_analysis_begin: {
        Args: {
          p_actor: string
          p_case: string
          p_hash: string
          p_id: string
          p_job?: string
          p_mode: string
        }
        Returns: Json
      }
      case_document_analysis_fail: {
        Args: { p_actor: string; p_case: string; p_id: string }
        Returns: undefined
      }
      case_document_analysis_finish: {
        Args: {
          p_actor: string
          p_case: string
          p_id: string
          p_patch: Json
          p_result: Json
        }
        Returns: Json
      }
      case_document_analysis_inspect: {
        Args: { p_actor: string; p_case: string }
        Returns: Json
      }
      case_document_analysis_job: {
        Args: { p_actor: string; p_job: string }
        Returns: Json
      }
      check_quotation_ownership_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          metric: string
          value: string
        }[]
      }
      claim_attachment_for_analysis: {
        Args: { p_attachment_id: string; p_claim_ts: string }
        Returns: string
      }
      claim_generation_recipe_attempt: {
        Args: {
          p_actor: string
          p_attempt: string
          p_fence: string
          p_grant: string
          p_hash: string
        }
        Returns: Json
      }
      client_gap_current_guard_v1: {
        Args: { p_case: string; p_data: Json }
        Returns: boolean
      }
      client_gap_lock_v1: { Args: { p_case: string }; Returns: undefined }
      client_gap_scope_matches_v1: {
        Args: { p_case: string; p_data: Json }
        Returns: boolean
      }
      client_gap_snapshot_v1: { Args: { p_case: string }; Returns: Json }
      commercial_actor_guard: {
        Args: { p_actor: string; p_case: string }
        Returns: undefined
      }
      commercial_create_version: {
        Args: { p_actor: string; p_revision: string; p_snapshot: Json }
        Returns: Json
      }
      commercial_read: { Args: { p_case_id: string }; Returns: Json }
      commercial_source_context: {
        Args: { p_case: string; p_source: string }
        Returns: Json
      }
      commercial_store: {
        Args: {
          p_actor: string
          p_case: string
          p_context_hash: string
          p_draft: Json
          p_id: string
          p_parent: string
          p_request: Json
          p_source: string
          p_source_hash: string
        }
        Returns: Json
      }
      commit_decision_atomic: {
        Args: {
          p_case_id: string
          p_decision_type: string
          p_facts_hash?: string
          p_gaps_hash?: string
          p_idempotency_key: string
          p_override_reason?: string
          p_override_value?: string
          p_proposal_id: string
          p_selected_key: string
          p_user_id?: string
        }
        Returns: Json
      }
      complete_lot_pricing: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_lot_heads: Json
          p_pad_heads: Json
          p_result: Json
          p_run_id: string
          p_weight_head_id: string
        }
        Returns: undefined
      }
      complete_pad_group_pricing: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_heads: Json
          p_result: Json
          p_run_id: string
        }
        Returns: undefined
      }
      complete_pad_weight_pricing: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_heads: Json
          p_result: Json
          p_run_id: string
          p_weight_head_id: string
        }
        Returns: undefined
      }
      container_designation_type: { Args: { p_raw: string }; Returns: string }
      container_revision_value_key: {
        Args: { p_key: string; p_type: string; p_value: Json }
        Returns: Json
      }
      create_canonical_quotation_version: {
        Args: {
          p_actor: string
          p_case: string
          p_lines: Json
          p_run: string
          p_snapshot: Json
        }
        Returns: Json
      }
      create_mailbox_config: {
        Args: { p_config: Json; p_password: string }
        Returns: Json
      }
      create_scenario_quotation_version: {
        Args: {
          p_actor_user_id: string
          p_case_id: string
          p_expected_scope_hash: string
          p_idempotency_key: string
          p_scenario_id: string
          p_scenario_pricing_run_id: string
        }
        Returns: Json
      }
      customs_basis_context: { Args: { p_case: string }; Returns: Json }
      customs_basis_get: {
        Args: { p_actor: string; p_case: string; p_id: string }
        Returns: Json
      }
      customs_basis_read: { Args: { p_case: string }; Returns: Json }
      customs_basis_store: {
        Args: {
          p_actor: string
          p_case: string
          p_context_hash: string
          p_decision: Json
          p_id: string
          p_parent: string
        }
        Returns: Json
      }
      document_analysis_actor: {
        Args: { p_actor: string; p_case: string }
        Returns: undefined
      }
      document_analysis_context: { Args: { p_case: string }; Returns: Json }
      document_analysis_has_text: { Args: { p_text: string }; Returns: boolean }
      email_revision_source_order: {
        Args: { p_new: string; p_old: string; p_sources: Json }
        Returns: number
      }
      email_revision_value_key: {
        Args: { p_type: string; p_value: Json }
        Returns: Json
      }
      equipment_notation_inventory: { Args: { p_value: Json }; Returns: Json }
      fee_line_code_is_reserved: { Args: { p_code: string }; Returns: boolean }
      finalize_attachment_analysis: {
        Args: {
          p_attachment_id: string
          p_claim_ts: string
          p_extracted_data: Json
          p_extracted_text: string
        }
        Returns: string
      }
      finalize_attachment_analysis_error: {
        Args: {
          p_attachment_id: string
          p_claim_ts: string
          p_extracted_data: Json
          p_extracted_text: string
        }
        Returns: undefined
      }
      finalize_quotation_ownership: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      finish_generation_email_lease: {
        Args: { p_actor: string; p_fence: string; p_lease: string }
        Returns: Json
      }
      finish_generation_recipe_attempt: {
        Args: {
          p_actor: string
          p_attempt: string
          p_body: string
          p_engine_verified: boolean
          p_fence: string
          p_subject: string
          p_to: string
        }
        Returns: Json
      }
      frp_build_artifact: {
        Args: {
          p_capture: string
          p_case: string
          p_head_generation: number
          p_inventory_hash: string
          p_revision: string
        }
        Returns: Json
      }
      frp_mutate: {
        Args: {
          p_action: string
          p_actor: string
          p_case: string
          p_expected_generation: number
          p_expected_projection: string
          p_expected_revision: string
          p_key: string
          p_payload: Json
        }
        Returns: Json
      }
      frp_no_promotion_key: { Args: { j: Json }; Returns: boolean }
      frp_read: { Args: { p_actor: string; p_case: string }; Returns: Json }
      frs_admin_set_reviewer: {
        Args: {
          p_active: boolean
          p_operator: string
          p_reason: string
          p_user: string
        }
        Returns: number
      }
      frs_apply_review: {
        Args: {
          p: Json
          p_actor: string
          p_case: string
          p_generation: number
          p_revision: string
        }
        Returns: Json
      }
      frs_assertions_valid: { Args: { i: Json }; Returns: boolean }
      frs_build_capture: {
        Args: {
          p_actor: string
          p_capture: string
          p_case: string
          p_generation: number
          p_head: string
          p_inventory: Json
        }
        Returns: Json
      }
      frs_hash: { Args: { j: Json }; Returns: string }
      frs_instant: { Args: { s: string }; Returns: boolean }
      frs_inventory: { Args: { p_case: string }; Returns: Json }
      frs_keys: {
        Args: { j: Json; optional?: string[]; required: string[] }
        Returns: boolean
      }
      frs_mutate: {
        Args: {
          p_action: string
          p_actor: string
          p_case: string
          p_expected_generation: number
          p_expected_revision: string
          p_key: string
          p_payload: Json
        }
        Returns: Json
      }
      frs_read: {
        Args: { p_actor: string; p_case: string; p_revision?: string }
        Returns: Json
      }
      frs_result_valid: { Args: { i: Json; r: Json }; Returns: boolean }
      frs_target: { Args: { a: Json }; Returns: Json }
      frs_text: { Args: { j: Json; max_len?: number }; Returns: boolean }
      frs_utf16_length: { Args: { s: string }; Returns: number }
      frs_value: { Args: { field: string; j: Json }; Returns: boolean }
      generation_recipe_assert_service: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      generation_recipe_lock_actor: {
        Args: { p_actor: string }
        Returns: undefined
      }
      generation_recipe_target_valid: {
        Args: { p_case: string; p_email: string }
        Returns: boolean
      }
      get_next_pricing_run_number: {
        Args: { p_case_id: string }
        Returns: number
      }
      get_next_quotation_version_number: {
        Args: { p_case_id: string }
        Returns: number
      }
      has_case_read_access: { Args: { _case_id: string }; Returns: boolean }
      has_case_write_access: { Args: { _case_id: string }; Returns: boolean }
      has_pad_admin_role: { Args: Record<PropertyKey, never>; Returns: boolean }
      has_role_admin_role: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      has_tariff_admin_role: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      has_workspace_access: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      insert_historical_quotation_atomic: {
        Args: { p_lines: Json; p_metadata?: Json; p_quotation: Json }
        Returns: string
      }
      insert_quotation_version_atomic: {
        Args: {
          p_case_id: string
          p_created_by: string
          p_id: string
          p_pricing_run_id: string
          p_snapshot: Json
          p_version_number: number
        }
        Returns: string
      }
      manage_quote_scenario: {
        Args: {
          p_actor_user_id: string
          p_blocked_reason?: string
          p_case_id: string
          p_idempotency_key: string
          p_links?: Json
          p_open_points?: Json
          p_operation: string
          p_request_fingerprint: string
          p_revision_reason?: string
          p_scenario_id?: string
          p_scope_snapshot?: Json
          p_status?: string
          p_title?: string
        }
        Returns: Json
      }
      manage_scenario_assumption: {
        Args: {
          p_actor_user_id: string
          p_assumed_fact_key?: string
          p_assumed_value?: Json
          p_assumed_value_type?: string
          p_assumption_id?: string
          p_assumption_type?: string
          p_basis?: string
          p_case_id: string
          p_client_gap_request_id?: string
          p_client_visible?: boolean
          p_gap_key?: string
          p_idempotency_key: string
          p_metadata?: Json
          p_operation: string
          p_request_fingerprint: string
          p_risk_level?: string
          p_scope_key?: string
          p_source_refs?: Json
          p_source_type?: string
          p_statement?: string
        }
        Returns: Json
      }
      mark_generation_recipe_uncertain: {
        Args: { p_actor: string; p_attempt: string; p_fence: string }
        Returns: Json
      }
      migrate_legacy_imap_secrets: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      migrate_legacy_quotations: {
        Args: { owner_user_id: string }
        Returns: string
      }
      normalize_carrier_code: { Args: { p_carrier: string }; Returns: string }
      persist_imap_import_batch: {
        Args: {
          p_account: Json
          p_config_id: string
          p_mailbox: string
          p_messages: Json
          p_root_message_id: string
          p_uid_validity: number
        }
        Returns: Json
      }
      promote_scenario_assumption: {
        Args: {
          p_actor_user_id: string
          p_assumption_id: string
          p_attested: boolean
          p_case_id: string
          p_expect_no_current_fact: boolean
          p_expected_assumption_status: string
          p_expected_current_fact_id?: string
          p_expected_scope_hash?: string
          p_expected_value: Json
          p_expected_value_type: string
          p_fact_key: string
          p_idempotency_key: string
          p_promotion_basis: string
          p_request_fingerprint: string
          p_scenario_id?: string
        }
        Returns: Json
      }
      propagate_classification_candidate_to_fact: {
        Args: { p_candidate_id: string; p_idempotency_key: string }
        Returns: Json
      }
      quote_fact_promotion_allowlist: {
        Args: Record<PropertyKey, never>
        Returns: {
          allowed_values: string[]
          fact_category: string
          fact_key: string
          integer_only: boolean
          max_value: number
          min_value: number
          value_type: string
        }[]
      }
      quote_fact_promotion_monetary_token: {
        Args: { p_key: string }
        Returns: boolean
      }
      quote_fact_promotion_violation: {
        Args: { p_fact_key: string; p_value: Json; p_value_type: string }
        Returns: string
      }
      quote_request_line_fingerprint: {
        Args: {
          p_extracted_facts: Json
          p_line_label: string
          p_segment_text: string
          p_source_excerpt: string
        }
        Returns: string
      }
      quote_scenario_cargo_unit_v2_violation: {
        Args: { p_path: string; p_unit: Json }
        Returns: string
      }
      quote_scenario_cargo_unit_violation: {
        Args: { p_path: string; p_unit: Json }
        Returns: string
      }
      quote_scenario_derive_open_points: {
        Args: { p_snapshot: Json }
        Returns: Json
      }
      quote_scenario_is_enum: {
        Args: { p_allowed: string[]; p_value: Json }
        Returns: boolean
      }
      quote_scenario_is_int: {
        Args: { p_max: number; p_min: number; p_value: Json }
        Returns: boolean
      }
      quote_scenario_is_ref: { Args: { p_value: Json }; Returns: boolean }
      quote_scenario_monetary_token: {
        Args: { p_key: string }
        Returns: boolean
      }
      quote_scenario_open_point: {
        Args: { p_code: string; p_ref: string }
        Returns: Json
      }
      quote_scenario_place_violation: {
        Args: { p_path: string; p_place: Json }
        Returns: string
      }
      quote_scenario_scope_v2_violation: {
        Args: { p_snapshot: Json }
        Returns: string
      }
      quote_scenario_scope_violation: {
        Args: { p_snapshot: Json }
        Returns: string
      }
      quote_scenario_snapshot_violation: {
        Args: { p_depth?: number; p_node: Json }
        Returns: string
      }
      quote_scenario_unknown_key: {
        Args: { p_allowed: string[]; p_node: Json }
        Returns: string
      }
      read_generation_recipe_receipt: {
        Args: {
          p_actor: string
          p_case: string
          p_email: string
          p_grant: string
        }
        Returns: Json
      }
      read_lot_confirmation_context: {
        Args: { p_case_id: string }
        Returns: Json
      }
      read_mailbox_secret: { Args: { p_config_id: string }; Returns: string }
      read_maritime_fee_case_context: {
        Args: { p_case_id: string }
        Returns: Json
      }
      read_pad_group_context: { Args: { p_case_id: string }; Returns: Json }
      read_pad_weight_context: { Args: { p_case_id: string }; Returns: Json }
      record_lot_confirmation: {
        Args: { p_actor: string; p_case_id: string; p_request: Json }
        Returns: Json
      }
      record_maritime_fee_decision: {
        Args: {
          p_actor_user_id: string
          p_case_id: string
          p_currency: string
          p_decided_amount_xof: number
          p_decision_action: string
          p_decision_key: string
          p_decision_source: string
          p_evidence_level: string
          p_expected_decision_version: number
          p_idempotency_key: string
          p_input_snapshot_hash: string
          p_justification: string
          p_proposal_category: string
          p_proposal_fingerprint: string
          p_proposal_id: string
          p_proposal_snapshot: Json
          p_request_fingerprint: string
          p_source_reference: string
          p_suggested_amount_xof: number
        }
        Returns: Json
      }
      record_pad_group_confirmation: {
        Args: { p_actor: string; p_case_id: string; p_request: Json }
        Returns: Json
      }
      record_pad_weight_reconciliation: {
        Args: { p_actor: string; p_case_id: string; p_request: Json }
        Returns: Json
      }
      record_quote_scenario_pricing_run: {
        Args: {
          p_actor_user_id: string
          p_case_id: string
          p_expected_scope_hash: string
          p_idempotency_key: string
          p_request_fingerprint: string
          p_result: Json
          p_scenario_id: string
        }
        Returns: Json
      }
      register_generation_recipe_grant: {
        Args: {
          p_actor: string
          p_case: string
          p_email: string
          p_expires: string
          p_grant: string
          p_hash: string
          p_starts: string
        }
        Returns: Json
      }
      release_attachment_claim: {
        Args: { p_attachment_id: string; p_claim_ts: string }
        Returns: undefined
      }
      replace_mailbox_secret: {
        Args: { p_config_id: string; p_password: string }
        Returns: undefined
      }
      replace_quote_request_lines: {
        Args: { p_case_id: string; p_lines: Json }
        Returns: number
      }
      reprocess_case_equipment: {
        Args: {
          p_actor: string
          p_case: string
          p_command: string
          p_expected_fact: string
          p_expected_revision: string
          p_groups: Json
          p_manifest: Json
        }
        Returns: Json
      }
      reset_attachment_for_retry: {
        Args: { p_attachment_id: string }
        Returns: string
      }
      retired_equipment_candidate: {
        Args: { p_candidate: Json; p_fact: string }
        Returns: boolean
      }
      revoke_generation_recipe_grant: {
        Args: {
          p_actor: string
          p_case: string
          p_email: string
          p_grant: string
        }
        Returns: Json
      }
      select_quotation_version: {
        Args: { p_case_id: string; p_version_id: string }
        Returns: undefined
      }
      set_intake_facts_batch: {
        Args: {
          p_batch_key: string
          p_case_id: string
          p_facts: Json
          p_source_excerpt: string
          p_source_type: string
          p_workflow_key: string
        }
        Returns: Json
      }
      set_mailbox_secret: {
        Args: { p_config_id: string; p_password: string }
        Returns: undefined
      }
      supersede_fact: {
        Args: {
          p_case_id: string
          p_confidence?: number
          p_fact_category: string
          p_fact_key: string
          p_source_attachment_id?: string
          p_source_email_id?: string
          p_source_excerpt?: string
          p_source_type?: string
          p_value_date?: string
          p_value_json?: Json
          p_value_number?: number
          p_value_text?: string
        }
        Returns: string
      }
      sync_pad_group_gap: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_heads: Json
          p_question: string
          p_ready: boolean
        }
        Returns: undefined
      }
      sync_pad_weight_gap: {
        Args: {
          p_case_id: string
          p_context_hash: string
          p_heads: Json
          p_question: string
          p_ready: boolean
          p_weight_head_id: string
        }
        Returns: undefined
      }
      unicode_equipment_inventory: {
        Args: { p_excerpt: string }
        Returns: Json
      }
      upsert_cargo_equipment: {
        Args: {
          p_cargo_line_id?: string
          p_case_id: string
          p_equipment_type?: string
          p_quantity?: number
          p_source_email_id?: string
          p_source_excerpt?: string
          p_source_quote_request_line_id?: string
          p_status?: string
        }
        Returns: string
      }
      upsert_cargo_line: {
        Args: {
          p_case_id: string
          p_description?: string
          p_hs_code?: string
          p_line_index: number
          p_pieces_count?: number
          p_source_email_id?: string
          p_source_excerpt?: string
          p_source_quote_request_line_id?: string
          p_status?: string
          p_supersedes_cargo_line_id?: string
          p_value_currency?: string
          p_value_number?: number
          p_volume_cbm?: number
          p_weight_kg?: number
        }
        Returns: string
      }
      upsert_rate_limit_bucket: {
        Args: {
          p_function_name: string
          p_user_id: string
          p_window_start: string
        }
        Returns: number
      }
    }
    Enums: {
      confidence_level: "low" | "medium" | "high"
      decision_type:
        | "regime"
        | "routing"
        | "services"
        | "incoterm"
        | "container"
      quote_case_status:
        | "NEW_THREAD"
        | "RFQ_DETECTED"
        | "FACTS_PARTIAL"
        | "NEED_INFO"
        | "READY_TO_PRICE"
        | "PRICING_RUNNING"
        | "PRICED_DRAFT"
        | "HUMAN_REVIEW"
        | "SENT"
        | "ARCHIVED"
        | "DECISIONS_PENDING"
        | "DECISIONS_COMPLETE"
        | "ACK_READY_FOR_PRICING"
        | "QUOTED_VERSIONED"
        | "INTAKE"
        | "ACCEPTED"
        | "REJECTED"
      quote_request_type:
        | "SEA_FCL_IMPORT"
        | "SEA_LCL_IMPORT"
        | "SEA_BREAKBULK_IMPORT"
        | "AIR_IMPORT"
        | "ROAD_IMPORT"
        | "MULTIMODAL_IMPORT"
        | "AIR_CROSS_TRADE"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      confidence_level: ["low", "medium", "high"],
      decision_type: ["regime", "routing", "services", "incoterm", "container"],
      quote_case_status: [
        "NEW_THREAD",
        "RFQ_DETECTED",
        "FACTS_PARTIAL",
        "NEED_INFO",
        "READY_TO_PRICE",
        "PRICING_RUNNING",
        "PRICED_DRAFT",
        "HUMAN_REVIEW",
        "SENT",
        "ARCHIVED",
        "DECISIONS_PENDING",
        "DECISIONS_COMPLETE",
        "ACK_READY_FOR_PRICING",
        "QUOTED_VERSIONED",
        "INTAKE",
        "ACCEPTED",
        "REJECTED",
      ],
      quote_request_type: [
        "SEA_FCL_IMPORT",
        "SEA_LCL_IMPORT",
        "SEA_BREAKBULK_IMPORT",
        "AIR_IMPORT",
        "ROAD_IMPORT",
        "MULTIMODAL_IMPORT",
        "AIR_CROSS_TRADE",
      ],
    },
  },
} as const
