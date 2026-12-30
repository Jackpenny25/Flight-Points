import { createContext, useContext } from 'react';
import { api } from '../../utils/api';
import { getToken, getUser } from '../../utils/auth';

// A preview mounts its own client. Even delayed event handlers retain that client.
export const FlightSession = createContext({ api, getUser, getToken, preview: false });
export const useFlightSession = () => useContext(FlightSession);
