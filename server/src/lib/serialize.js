/** Convert DB rows (snake_case) into API objects (camelCase). */

const parseJson = (s, fallback) => {
  try { return JSON.parse(s); } catch { return fallback; }
};

export const client = (r) => r && ({
  id: r.id,
  familyName: r.family_name,
  contactName: r.contact_name,
  phone: r.phone,
  email: r.email,
  address: r.address,
  emergencyContact: r.emergency_contact,
  emergencyPhone: r.emergency_phone,
  vetName: r.vet_name,
  vetPhone: r.vet_phone,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const pet = (r) => r && ({
  id: r.id,
  clientId: r.client_id,
  name: r.name,
  species: r.species,
  breed: r.breed,
  age: r.age,
  weight: r.weight,
  sex: r.sex,
  color: r.color,
  food: r.food,
  medications: parseJson(r.medications, []),
  vaccinations: r.vaccinations,
  rabiesExpires: r.rabies_expires || '',
  notes: r.notes,
  photoId: r.photo_id || '',
  active: !!r.active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const file = (r) => r && ({
  id: r.id, petId: r.pet_id || '', clientId: r.client_id || '', filename: r.filename, mime: r.mime, size: r.size, uploadedAt: r.uploaded_at,
});

export const booking = (r) => r && ({
  id: r.id,
  clientId: r.client_id,
  status: r.status,
  startDate: r.start_date,
  startTime: r.start_time,
  endDate: r.end_date,
  endTime: r.end_time,
  notes: r.notes,
  source: r.source,
  checkedInAt: r.checked_in_at || '',
  checkedOutAt: r.checked_out_at || '',
  checkinNotes: r.checkin_notes,
  checkoutNotes: r.checkout_notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const request = (r) => r && ({
  id: r.id,
  status: r.status,
  kind: r.kind || 'booking',
  details: parseJson(r.details || '{}', {}),
  name: r.name,
  phone: r.phone,
  email: r.email,
  returning: !!r.is_returning,
  pets: parseJson(r.pets, []),
  startDate: r.start_date,
  startTime: r.start_time,
  endDate: r.end_date,
  endTime: r.end_time,
  notes: r.notes,
  bookingId: r.booking_id || '',
  staffNotes: r.staff_notes,
  createdAt: r.created_at,
  handledAt: r.handled_at || '',
});

export const careLog = (r) => r && ({
  id: r.id,
  bookingId: r.booking_id,
  petId: r.pet_id,
  date: r.date,
  breakfast: !!r.breakfast,
  dinner: !!r.dinner,
  medsGiven: !!r.meds_given,
  walks: r.walks,
  behavior: r.behavior,
  notes: r.notes,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

export const message = (r) => r && ({
  id: r.id, name: r.name, email: r.email, phone: r.phone, message: r.message, status: r.status, createdAt: r.created_at,
});
