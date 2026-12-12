-- Business class as its own cabin (ValueJet C/J; VARS business/first fares).
ALTER TYPE "CabinClass" ADD VALUE IF NOT EXISTS 'BUSINESS';
