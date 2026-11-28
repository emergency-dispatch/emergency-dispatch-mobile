export interface SpecialSpecificInfo {
  preferredLanguage: string; // "Tiếng Việt", "Tiếng Anh", v.v.
  dependentsNote: string; // "Có trẻ sơ sinh 6 tháng và người già 80 tuổi sống cùng"
  householdMembersCount?: number;
}

export interface UserEmergencyProfile {
  // 1. Thông tin định danh & Liên lạc
  id: string;
  fullName: string;
  phoneNumber: string;
  email?: string;
  avatarUrl?: string;
  idCardNumber?: string; // CCCD / CMND
  address: string; // Địa chỉ thường trú / Nơi ở cố định
  dateOfBirth?: string;
  gender?: 'Nam' | 'Nữ' | 'Khác';

  // 2. Thông tin bổ sung đặc thù
  specialInfo: SpecialSpecificInfo;

  isVerified?: boolean;
  updatedAt: string;
}
