function toPublicRoom(record) {
  if (!record || !Number.isInteger(record.id) || record.id < 1 || record.id > 2147483647
    || typeof record.name !== 'string' || !record.name.trim()
    || (record.location !== null && typeof record.location !== 'string')
    || !Number.isInteger(record.capacity) || record.capacity < 1 || record.capacity > 2147483647
    || (record.amenities !== null && typeof record.amenities !== 'string')
    || ![true, false, null].includes(record.isAvailable)
    || (record.createdAt !== null && (!(record.createdAt instanceof Date)
      || !Number.isFinite(record.createdAt.getTime())))) throw new TypeError('Invalid room record.');
  return { id: record.id, name: record.name, location: record.location, capacity: record.capacity,
    amenities: record.amenities ?? '', status: record.isAvailable === null ? null : record.isAvailable ? 'available' : 'maintenance',
    createdAt: record.createdAt === null ? null : record.createdAt.toISOString() };
}

module.exports = { toPublicRoom };
