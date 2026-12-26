/**
 * Fictional franchises and players, on purpose: an LLM has no memorised stats
 * about people who do not exist, so anything it says must come from our data.
 *
 * bat: 0-1 batting skill. bowl: 0-1 bowling skill (0 = does not bowl).
 */
const squad = (teamId, rows) =>
  rows.map(([name, bat, bowl, keeper], i) => ({ id: `${teamId}-${i + 1}`, name, bat, bowl, keeper: Boolean(keeper) }));

export const TEAMS = {
  MUM: {
    id: 'MUM', name: 'Mumbai Mavericks', short: 'MUM',
    players: squad('mum', [
      ['Aarav Deshmukh', 0.86, 0], ['Kabir Rane', 0.8, 0], ['Rohan Talpade', 0.9, 0],
      ['Yash Kulkarni', 0.78, 0.35], ['Imran Qureshi', 0.74, 0, true], ['Dev Malhotra', 0.72, 0.62],
      ['Nikhil Sawant', 0.55, 0.68], ['Arjun Bhosle', 0.38, 0.76], ['Farhan Shaikh', 0.24, 0.84],
      ['Tejas Gokhale', 0.18, 0.8], ['Vikrant Jadhav', 0.12, 0.9],
    ]),
  },
  CHE: {
    id: 'CHE', name: 'Chennai Cyclones', short: 'CHE',
    players: squad('che', [
      ['Karthik Raman', 0.87, 0], ['Surya Narayan', 0.79, 0], ['Vignesh Iyer', 0.85, 0],
      ['Pranav Sundar', 0.8, 0.3], ['Ashwath Pillai', 0.76, 0, true], ['Joel Fernando', 0.7, 0.64],
      ['Harish Babu', 0.58, 0.7], ['Madhan Selvam', 0.36, 0.78], ['Dinesh Murthy', 0.25, 0.82],
      ['Arun Prakash', 0.16, 0.86], ['Senthil Kumaran', 0.1, 0.88],
    ]),
  },
  BLR: {
    id: 'BLR', name: 'Bengaluru Blazers', short: 'BLR',
    players: squad('blr', [
      ['Nihal Gowda', 0.88, 0], ['Rakshit Hegde', 0.77, 0], ['Aditya Shenoy', 0.84, 0],
      ['Manoj Reddy', 0.79, 0.28], ['Chetan Naik', 0.73, 0, true], ['Varun Achar', 0.71, 0.6],
      ['Sanjay Kamath', 0.5, 0.71], ['Pavan Shetty', 0.34, 0.79], ['Irfan Pasha', 0.22, 0.85],
      ['Lokesh Rao', 0.17, 0.81], ['Girish Bhat', 0.11, 0.87],
    ]),
  },
  KOL: {
    id: 'KOL', name: 'Kolkata Comets', short: 'KOL',
    players: squad('kol', [
      ['Anirban Sen', 0.85, 0], ['Subho Mitra', 0.81, 0], ['Rishav Dutta', 0.83, 0],
      ['Zaid Alam', 0.8, 0.32], ['Partha Ghosh', 0.72, 0, true], ['Debjit Roy', 0.69, 0.63],
      ['Kunal Bose', 0.54, 0.69], ['Shamim Akhtar', 0.35, 0.8], ['Tanmoy Pal', 0.23, 0.83],
      ['Ritwik Saha', 0.15, 0.82], ['Jayanta Das', 0.1, 0.89],
    ]),
  },
};

export const SEED_MATCHES = [
  { _id: 'demo', title: 'Mumbai Mavericks v Chennai Cyclones', venue: 'Marine Drive Oval, Mumbai', teams: ['MUM', 'CHE'], loop: true, running: true },
  { _id: 'blr-kol', title: 'Bengaluru Blazers v Kolkata Comets', venue: 'Garden City Ground, Bengaluru', teams: ['BLR', 'KOL'], loop: false, running: false },
  { _id: 'che-kol', title: 'Chennai Cyclones v Kolkata Comets', venue: 'Coromandel Park, Chennai', teams: ['CHE', 'KOL'], loop: false, running: false },
];
