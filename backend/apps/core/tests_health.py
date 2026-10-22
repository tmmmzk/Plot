from unittest.mock import patch

from django.db import DatabaseError
from django.test import TestCase


class HealthApiTests(TestCase):
    def test_health_reflects_database_availability(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

        with patch("plot.api.connection.cursor", side_effect=DatabaseError("unavailable")):
            response = self.client.get("/api/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"status": "unavailable"})
