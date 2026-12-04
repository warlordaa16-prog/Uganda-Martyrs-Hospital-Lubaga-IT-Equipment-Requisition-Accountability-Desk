export interface UserProfile {
  id: number;
  staff_number: string;
  first_name?: string;
  last_name?: string;
  full_name: string;
  department_id: number;
  department_name: string;
  department_code: string;
  job_title: string;
  email: string;
  telephone: string;
  username: string;
  role: 'ADMIN' | 'STAFF';
  is_active: number;
  is_verified?: number;
  auth_provider?: string;
  must_change_password: number;
  last_login_at: string | null;
  biometric_count: number;
  unread_notifications: number;
}

export interface Department {
  id: number;
  name: string;
  code: string;
  head_of_department: string;
  location: string;
  is_active: number;
  staff_count?: number;
}

export interface EquipmentCategory {
  id: number;
  name: string;
  code_prefix: string;
  description: string;
  model_count?: number;
  unit_count?: number;
}

export interface CategoryStockItem {
  id: number;
  name: string;
  code_prefix: string;
  description: string;
  total_units: number;
  available_units: number;
  reserved_units?: number;
  borrowed_units: number;
}

export interface EquipmentModel {
  id: number;
  category_id: number;
  category_name: string;
  code_prefix: string;
  name: string;
  brand: string;
  model: string;
  description: string;
  is_active?: number;
  total_units: number;
  available_units: number;
  reserved_units: number;
  borrowed_units: number;
  maintenance_units?: number;
  damaged_units?: number;
  unavailable_units?: number;
  earliest_expected_return?: string | null;
}

export interface EquipmentUnit {
  id: number;
  equipment_id: number;
  equipment_name: string;
  brand: string;
  model: string;
  category_id: number;
  category_name: string;
  code_prefix: string;
  asset_code: string;
  serial_number: string;
  acquisition_date: string;
  physical_condition: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';
  current_location: string;
  status: 'AVAILABLE' | 'RESERVED' | 'BORROWED' | 'UNDER_MAINTENANCE' | 'DAMAGED' | 'RETIRED' | 'LOST';
  notes: string;
  current_holder_name?: string | null;
  current_holder_staff_no?: string | null;
  current_holder_department?: string | null;
  expected_return_date?: string | null;
}

export interface WebAuthnCredentialItem {
  id: number;
  credential_id: string;
  device_type: string;
  backed_up: number;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  message: string;
  related_entity_type: string;
  related_entity_id: number | null;
  is_read: number;
  email_status: string;
  email_error: string;
  created_at: string;
  read_at: string | null;
}
