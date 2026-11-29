const categories = require('../../shared/categories.json');
const categoryIds = categories.map(category => category.value);
// Retain stored legacy values; old clients may still submit `general`.
const submittedCategory = value => value === 'general' ? 'other' : categoryIds.includes(value) ? value : null;
module.exports = { categories, categoryIds, submittedCategory };
