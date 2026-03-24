import { BrowserRouter, Routes, Route } from 'react-router-dom'
import Background from './components/Background'
import RecommendationPage from './pages/RecommendationPage'
import EvaluationPage from './pages/EvaluationPage'

export default function App() {
  return (
    <BrowserRouter>
      {/* Fixed background layer — always visible behind all pages */}
      <Background />

      <Routes>
        <Route path="/"           element={<RecommendationPage />} />
        <Route path="/evaluation" element={<EvaluationPage />} />
      </Routes>
    </BrowserRouter>
  )
}
